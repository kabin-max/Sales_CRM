import { beforeEach, describe, expect, it } from 'vitest';
import { __setHrActorForTests, __setHrTransportForTests, memoryFileStore } from '../hrms/client';
import { hrApi } from '../hrms/api';
import { MemoryHrRepo } from '../../../supabase/functions/_shared/hrms/memoryRepo';
import { MemoryMailer } from '../../../supabase/functions/_shared/hrms/mailer';
import { createAwsAtsProvider } from '../../../supabase/functions/_shared/hrms/cvScreening';
import type { AtsProvider } from '../../../supabase/functions/_shared/hrms/repo';
import type { Profile } from '@/types/crm';

const HR_USER: Pick<Profile, 'id' | 'email' | 'full_name' | 'role' | 'department_code' | 'org_role' | 'status'> = {
  id: 'emp-hr-1',
  email: 'hr@digosolution.com',
  full_name: 'Hira HR',
  role: 'hr',
  department_code: 'hr',
  org_role: 'team_lead',
  status: 'active',
};

const INTERVIEWER_USER: Pick<Profile, 'id' | 'email' | 'full_name' | 'role' | 'department_code' | 'org_role' | 'status'> = {
  id: 'emp-eng-1',
  email: 'dev@digosolution.com',
  full_name: 'Erina Engineer',
  role: 'marketing',
  department_code: 'marketing',
  org_role: 'team_lead',
  status: 'active',
};

describe('AWS Textract + Nova Lite ATS provider', () => {
  it('signs Textract DetectDocumentText and Bedrock Nova Lite Converse requests with SigV4', async () => {
    const calls: Array<{ url: string; method: string; headers: Record<string, string>; body: string }> = [];
    const provider = createAwsAtsProvider({
      accessKeyId: 'AKIAEXAMPLE',
      secretAccessKey: 'secret-example',
      region: 'ap-southeast-1',
      bedrockRegion: 'us-east-1',
      now: () => new Date('2026-12-14T08:00:00Z'),
      fetch: async (url, init) => {
        const hdrs = (init?.headers ?? {}) as Record<string, string>;
        calls.push({ url, method: init?.method ?? 'POST', headers: hdrs, body: typeof init?.body === 'string' ? init.body : '[binary]' });
        if (url.includes('textract.')) {
          return new Response(
            JSON.stringify({
              Blocks: [
                { BlockType: 'LINE', Text: 'Jane Doe' },
                { BlockType: 'LINE', Text: '5 years TypeScript, React, Node.js, AWS' },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            output: {
              message: {
                content: [
                  {
                    text: JSON.stringify({
                      score: 86,
                      summary: 'Strong match on TypeScript and AWS stack.',
                      matched_skills: ['TypeScript', 'React', 'AWS'],
                      missing_skills: ['GraphQL'],
                      strengths: ['5 years full-stack experience'],
                      concerns: ['No GraphQL listed'],
                      criteria: {
                        education: 'meets',
                        experience: 'meets',
                        technical_skills: 'meets',
                        qualifications: 'meets',
                        communication: 'meets',
                        eligibility: 'meets',
                      },
                    }),
                  },
                ],
              },
            },
          }),
          { status: 200 },
        );
      },
    });

    const singlePdf = new TextEncoder().encode('%PDF-1.4\n1 0 obj << /Type /Page >> endobj');
    const extracted = await provider.extractCvText({ bytes: singlePdf, mime: 'application/pdf', fileName: 'cv.pdf' });
    expect(extracted.text).toContain('Jane Doe');
    expect(extracted.method).toBe('textract_sync');

    const scored = await provider.scoreCandidate({
      job: {
        title: 'Senior Full Stack Engineer',
        department: 'Engineering',
        description: 'Build CRM apps',
        responsibilities: null,
        qualifications: '3+ years TS',
        skills: ['TypeScript', 'React', 'AWS', 'GraphQL'],
        experience_min_years: 3,
        experience_max_years: 7,
        questions: [],
      },
      candidate: {
        full_name: 'Jane Doe',
        education: 'BSc CS',
        experience: '5 years',
        skills: ['TypeScript'],
        cover_letter: null,
        answers: {},
      },
      cvText: extracted.text,
      methodUsed: extracted.method,
    });

    expect(scored.score).toBe(86);
    expect(scored.matched_skills).toEqual(['TypeScript', 'React', 'AWS']);
    expect(scored.missing_skills).toEqual(['GraphQL']);
    expect(calls[0].url).toBe('https://textract.ap-southeast-1.amazonaws.com/');
    expect(calls[0].headers['X-Amz-Target']).toBe('Textract.DetectDocumentText');
    expect(calls[0].headers.Authorization).toContain('AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE/20261214/ap-southeast-1/textract/aws4_request');
    expect(calls[1].url).toBe('https://bedrock-runtime.us-east-1.amazonaws.com/model/us.amazon.nova-lite-v1%3A0/converse');
    expect(calls[1].headers.Authorization).toContain('AWS4-HMAC-SHA256 Credential=AKIAEXAMPLE/20261214/us-east-1/bedrock/aws4_request');
  });

  it('uses S3 async Textract when multi-page PDF and TEXTRACT_S3_BUCKET is set, and falls back to Nova Lite PDF without S3', async () => {
    const multiPdf = new TextEncoder().encode('%PDF-1.4\n/Type /Page\n/Type /Page\n');
    const seen: string[] = [];
    const s3Provider = createAwsAtsProvider({
      accessKeyId: 'AKIA',
      secretAccessKey: 'SECRET',
      region: 'ap-southeast-1',
      textractBucket: 'digo-textract-tmp',
      sleep: async () => undefined,
      fetch: async (url, init) => {
        seen.push(`${init?.method ?? 'POST'} ${new URL(url).hostname}`);
        if (url.includes('.s3.')) return new Response('', { status: 200 });
        const target = ((init?.headers ?? {}) as Record<string, string>)['X-Amz-Target'];
        if (target === 'Textract.StartDocumentTextDetection') return new Response(JSON.stringify({ JobId: 'job-123' }), { status: 200 });
        if (target === 'Textract.GetDocumentTextDetection') {
          return new Response(JSON.stringify({ JobStatus: 'SUCCEEDED', Blocks: [{ BlockType: 'LINE', Text: 'Page 1 & 2 CV text' }] }), { status: 200 });
        }
        return new Response('{}', { status: 400 });
      },
    });
    const asyncOut = await s3Provider.extractCvText({ bytes: multiPdf, mime: 'application/pdf', fileName: 'multi.pdf' });
    expect(asyncOut.method).toBe('textract_async_s3');
    expect(asyncOut.text).toBe('Page 1 & 2 CV text');
    expect(seen).toContain('PUT digo-textract-tmp.s3.ap-southeast-1.amazonaws.com');
    expect(seen).toContain('DELETE digo-textract-tmp.s3.ap-southeast-1.amazonaws.com');

    const fallbackProvider = createAwsAtsProvider({
      accessKeyId: 'AKIA',
      secretAccessKey: 'SECRET',
      region: 'ap-southeast-1',
    });
    const fb = await fallbackProvider.extractCvText({ bytes: multiPdf, mime: 'application/pdf', fileName: 'multi.pdf' });
    expect(fb.method).toBe('nova_lite_pdf');
    expect(fb.usePdfWithNova).toBe(true);
    expect(fb.text).toBeNull();
  });
});

describe('Automated CV filtering workflow (score threshold 70%)', () => {
  let repo: MemoryHrRepo;
  let mailer: MemoryMailer;
  let scoreByCandidate: Record<string, number | 'FAIL'>;

  beforeEach(() => {
    repo = new MemoryHrRepo();
    repo.setDirectory([
      { id: HR_USER.id, email: HR_USER.email, full_name: HR_USER.full_name, department_code: 'hr', org_role: 'team_lead', status: 'active', job_title: 'HR Lead', manager_id: null },
      { id: INTERVIEWER_USER.id, email: INTERVIEWER_USER.email, full_name: INTERVIEWER_USER.full_name, department_code: 'marketing', org_role: 'team_lead', status: 'active', job_title: 'Engineer', manager_id: null },
    ]);
    mailer = new MemoryMailer('sent');
    scoreByCandidate = {};

    const mockAts: AtsProvider = {
      configured: () => true,
      extractCvText: async ({ bytes }) => {
        const text = new TextDecoder().decode(bytes);
        if (text.includes('CORRUPT')) throw new Error('Textract could not read PDF.');
        return { text, method: 'textract_sync', pageCount: 1 };
      },
      scoreCandidate: async (input) => {
        const val = scoreByCandidate[input.candidate.full_name];
        if (val === 'FAIL') throw new Error('Bedrock throttled');
        const score = typeof val === 'number' ? val : 50;
        return {
          score,
          summary: score >= 70 ? 'Strong fit for interview round.' : 'Missing core requirements.',
          matched_skills: score >= 70 ? ['TypeScript', 'React'] : ['HTML'],
          missing_skills: score >= 70 ? [] : ['TypeScript', 'AWS'],
          strengths: score >= 70 ? ['Exact match'] : ['Clear layout'],
          concerns: score >= 70 ? [] : ['Below required experience'],
          criteria: {
            technical_skills: score >= 70 ? 'meets' : 'not_met',
            experience: score >= 70 ? 'meets' : 'partial',
          },
          model_id: 'amazon.nova-lite-v1:0',
          extraction_method: 'textract_sync',
        };
      },
    };

    __setHrActorForTests(HR_USER);
    __setHrTransportForTests('memory', { repo, mailer, files: memoryFileStore(), ats: mockAts });
  });

  it('shortlists >=70% with interview-round email, keeps <70% ready for 1-click reject, protects failed scans, and hides ATS data from interviewers', async () => {
    const dept = await hrApi.saveDepartment(null, { name: 'Engineering', status: 'active' });
    const draftJob = await hrApi.saveJob(null, {
      title: 'Frontend Engineer',
      department_id: dept.id,
      description: 'Build TypeScript React interfaces.',
      qualifications: '2+ years frontend experience.',
      skills: ['TypeScript', 'React'],
      employment_type: 'full_time',
      positions: 1,
      work_arrangement: 'hybrid',
      location: 'Kathmandu',
    });
    const job = await hrApi.jobStatus(draftJob.id, 'publish');

    const cvBytes = btoa('%PDF-1.4 TypeScript React Developer');
    scoreByCandidate['Aasha Pass'] = 84;
    scoreByCandidate['Bikash Below'] = 52;
    scoreByCandidate['Chitra Broken'] = 'FAIL';

    const baseForm = {
      career_id: job.id,
      address: 'Kathmandu, Nepal',
      education: 'BSc Computer Science',
      experience: '4 years frontend development',
      cover_letter: 'Excited to apply for Frontend Engineer at Digo Solution.',
      consent: true,
    };

    await hrApi.apply({
      ...baseForm,
      full_name: 'Aasha Pass',
      email: 'aasha@example.com',
      phone: '9800000001',
      skills: ['TypeScript', 'React'],
      cv: { name: 'aasha.pdf', type: 'application/pdf', data: cvBytes },
    });

    await hrApi.apply({
      ...baseForm,
      full_name: 'Bikash Below',
      email: 'bikash@example.com',
      phone: '9800000002',
      skills: ['HTML'],
      cv: { name: 'bikash.pdf', type: 'application/pdf', data: cvBytes },
    });

    await hrApi.apply({
      ...baseForm,
      full_name: 'Chitra Broken',
      email: 'chitra@example.com',
      phone: '9800000003',
      skills: ['TypeScript'],
      cv: { name: 'chitra.pdf', type: 'application/pdf', data: cvBytes },
    });

    const apps = await hrApi.applications();
    const passApp = apps.find((a) => a.full_name === 'Aasha Pass')!;
    const belowApp = apps.find((a) => a.full_name === 'Bikash Below')!;
    const failApp = apps.find((a) => a.full_name === 'Chitra Broken')!;

    // >=70% moved directly to shortlisted and received interview-round email (without exposing score)
    expect(passApp.pipeline_status).toBe('shortlisted');
    expect(passApp.ats_score).toBe(84);
    expect(passApp.ats_decision).toBe('suitable');
    const passEmails = mailer.sent.filter((m) => m.to === 'aasha@example.com');
    expect(passEmails.some((m) => m.subject.includes('interview round'))).toBe(true);
    expect(passEmails.every((m) => !m.text.includes('84%'))).toBe(true);

    // <70% marked unsuitable in HR screening, awaiting HR 1-click reject & email
    expect(belowApp.pipeline_status).toBe('under_screening');
    expect(belowApp.ats_score).toBe(52);
    expect(belowApp.ats_decision).toBe('unsuitable');
    expect(belowApp.screening_decision).toBe('unsuitable');
    expect(mailer.sent.filter((m) => m.to === 'bikash@example.com').length).toBe(1); // ack only, no rejection yet

    const rejectedDetail = await hrApi.action(belowApp.id, {
      action: 'reject',
      send_email: true,
      reason: 'INTERNAL_BELOW_70',
    });
    expect(rejectedDetail.application.pipeline_status).toBe('rejected');
    const rejEmails = mailer.sent.filter((m) => m.to === 'bikash@example.com');
    expect(rejEmails.length).toBe(2);
    expect(rejEmails[1].text).not.toContain('INTERNAL_BELOW_70');
    expect(rejEmails[1].text).not.toContain('52%');

    // Failed scan leaves candidate in under_screening for manual review
    expect(failApp.pipeline_status).toBe('under_screening');
    expect(failApp.ats_status).toBe('failed');

    // Interviewer view must never expose ATS score/analysis
    await hrApi.schedule({
      application_id: passApp.id,
      round_name: 'Technical Round',
      interview_type: 'technical',
      date: new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10), // always in the future
      start_time: '11:00',
      end_time: '12:00',
      mode: 'online',
      meeting_url: 'https://meet.google.com/abc-defg-hij',
      interviewer_ids: [INTERVIEWER_USER.id],
    });
    __setHrActorForTests(INTERVIEWER_USER);
    const ivList = await hrApi.applications();
    expect(ivList.find((a) => a.id === passApp.id)?.ats_score).toBeNull();
    const ivDetail = await hrApi.application(passApp.id);
    expect(ivDetail.ats).toBeNull();

    // HR can manually scan a legacy application while automatic cron skips legacy rows
    __setHrActorForTests(HR_USER);
    const storedPass = await repo.get<{ cv_path: string }>('career_applications', passApp.id);
    const legacy = await repo.insert<{ id: string }>('career_applications', {
      id: 'legacy-app-1',
      application_code: 'APP-2026-00999',
      career_id: job.id,
      candidate_id: null,
      full_name: 'Aasha Pass',
      email: 'legacy@example.com',
      phone: null,
      skills: ['TypeScript'],
      answers: {},
      cv_path: storedPass!.cv_path,
      cv_url: null,
      source: 'legacy',
      pipeline_status: 'applied',
      status: 'New',
      ack_email_status: 'skipped',
      created_at: '2026-01-01T00:00:00Z',
      updated_at: '2026-01-01T00:00:00Z',
    });
    const scannedLegacy = await hrApi.scanCv(legacy.id);
    expect(scannedLegacy.ats?.score).toBe(84);
    expect(scannedLegacy.application.pipeline_status).toBe('shortlisted');
  });
});
