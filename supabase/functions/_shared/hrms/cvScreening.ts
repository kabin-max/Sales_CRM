/**
 * HRMS — Automated CV extraction (Amazon Textract + DOCX XML) and AI evaluation
 * (Amazon Nova Lite via Bedrock Runtime).
 *
 * Pure Web APIs + shared AWS SigV4 so the exact same module runs inside
 * Supabase Edge Functions (Deno), Vite dev middleware (Node), and Vitest.
 */
import { signedAwsFetch, type FetchLike } from './awsSigV4.ts';
import type { HrContext } from './context.ts';
import { toBase64 } from './format.ts';
import { ensure } from './policy.ts';
import { loadApp } from './recruitment.ts';
import type { AtsProvider, AtsScoreInput, AtsScoreOutput } from './repo.ts';
import {
  conflict,
  HrError,
  SCREENING_CRITERIA,
  type Application,
  type ApplicationAts,
  type CriterionRating,
  type CvProfile,
  type JobOpening,
  type Screening,
  type ScreeningCriterion,
} from './types.ts';

const MAX_CV_TEXT_CHARS = 40_000;
const MAX_CV_DOWNLOAD_BYTES = 15 * 1024 * 1024;

export interface AwsAtsConfig {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  bedrockRegion?: string | null;
  bedrockModelId?: string | null;
  textractBucket?: string | null;
  textractPrefix?: string | null;
  fetch?: FetchLike;
  sleep?: (ms: number) => Promise<void>;
  now?: () => Date;
}

/**
 * Amazon Nova models cannot be invoked on demand by their bare model ID; Bedrock
 * answers 400 "on-demand throughput isn't supported" and wants a cross-region
 * inference profile. A bare `amazon.*` ID gets the profile prefix for the
 * region's geography (ap-south-1 -> apac.amazon.nova-lite-v1:0). IDs that
 * already carry a prefix, and ARNs, are used as given.
 */
export function bedrockInferenceModelId(modelId: string, region: string): string {
  const id = modelId.trim();
  if (!id.startsWith('amazon.nova-')) return id;
  const geo = region.startsWith('us-gov-') ? 'us-gov' : region.startsWith('us-') ? 'us' : region.startsWith('eu-') ? 'eu' : region.startsWith('ap-') ? 'apac' : region.startsWith('ca-') ? 'ca' : region.startsWith('sa-') ? 'sa' : '';
  return geo ? `${geo}.${id}` : id;
}

function cleanText(raw: string): string {
  return raw
    .replace(/\u0000/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function estimatePdfPageCount(bytes: Uint8Array): number {
  const sample = new TextDecoder('latin1').decode(bytes);
  const matches = sample.match(/\/Type\s*\/Page\b(?!s)/g);
  return matches ? Math.max(1, matches.length) : 1;
}

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, h) => String.fromCharCode(parseInt(h, 16)));
}

async function inflateDeflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream is unavailable in this runtime.');
  }
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  await writer.write(copy);
  await writer.close();
  return new Uint8Array(await new Response(ds.readable).arrayBuffer());
}

/** One file from a ZIP archive (e.g. inside a .docx), without external deps; null if absent. */
async function readZipEntry(bytes: Uint8Array, wanted: string): Promise<Uint8Array | null> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const decoder = new TextDecoder('utf-8');

  // Find End of Central Directory (PK\x05\x06) to locate entry sizes reliably even with data descriptors.
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65_557); i -= 1) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error('Invalid DOCX archive (missing ZIP directory).');

  const cdCount = view.getUint16(eocdOffset + 10, true);
  let cdOffset = view.getUint32(eocdOffset + 16, true);

  for (let i = 0; i < cdCount && cdOffset + 46 <= bytes.length; i += 1) {
    if (view.getUint32(cdOffset, true) !== 0x02014b50) break;
    const compression = view.getUint16(cdOffset + 10, true);
    const compSize = view.getUint32(cdOffset + 20, true);
    const nameLen = view.getUint16(cdOffset + 28, true);
    const extraLen = view.getUint16(cdOffset + 30, true);
    const commentLen = view.getUint16(cdOffset + 32, true);
    const localHeaderOffset = view.getUint32(cdOffset + 42, true);
    const name = decoder.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + nameLen));

    if (name === wanted) {
      if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) return null;
      const lNameLen = view.getUint16(localHeaderOffset + 26, true);
      const lExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
      const slice = bytes.subarray(dataStart, dataStart + compSize);
      return compression === 0 ? slice : compression === 8 ? await inflateDeflateRaw(slice) : null;
    }
    cdOffset += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

/** Extracts text from a .docx ZIP archive's word/document.xml without external deps. */
export async function extractDocxText(bytes: Uint8Array): Promise<string> {
  const decoder = new TextDecoder('utf-8');
  const docXmlBytes = await readZipEntry(bytes, 'word/document.xml');
  if (!docXmlBytes) throw new Error('Could not find word/document.xml inside DOCX.');
  const xml = decoder.decode(docXmlBytes);
  const withBreaks = xml
    .replace(/<w:tab[^>]*\/>/g, '\t')
    .replace(/<w:br[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<\/w:tr>/g, '\n')
    .replace(/<\/w:tc>/g, ' | ')
    .replace(/<[^>]+>/g, '');
  return cleanText(decodeXmlEntities(withBreaks));
}

function linesFromTextractBlocks(blocks: Array<{ BlockType?: string; Text?: string }> | undefined): string {
  return cleanText(
    (blocks ?? [])
      .filter((b) => b.BlockType === 'LINE' && typeof b.Text === 'string')
      .map((b) => b.Text!.trim())
      .filter(Boolean)
      .join('\n'),
  );
}

function parseNovaJson(rawText: string): {
  score: number;
  summary: string;
  matched_skills: string[];
  missing_skills: string[];
  strengths: string[];
  concerns: string[];
  criteria: Partial<Record<ScreeningCriterion, CriterionRating>>;
  profile: CvProfile | null;
} {
  const cleaned = rawText
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  const jsonSlice = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  const obj = JSON.parse(jsonSlice) as Record<string, unknown>;

  const rawScore = Number(obj.score);
  if (!Number.isFinite(rawScore)) throw new Error('Amazon Nova Lite did not return a numeric score.');
  const score = Math.max(0, Math.min(100, Math.round(rawScore)));

  const strList = (v: unknown, max = 25): string[] =>
    Array.isArray(v) ? v.map((x) => String(x ?? '').trim()).filter(Boolean).slice(0, max) : [];

  const criteria: Partial<Record<ScreeningCriterion, CriterionRating>> = {};
  const rawCriteria = (obj.criteria && typeof obj.criteria === 'object' ? obj.criteria : {}) as Record<string, unknown>;
  for (const key of SCREENING_CRITERIA) {
    const val = String(rawCriteria[key] ?? '').trim().toLowerCase();
    if (val === 'meets' || val === 'partial' || val === 'not_met') criteria[key] = val;
  }

  return {
    score,
    summary: String(obj.summary ?? '').trim() || `Automated screening score: ${score}%.`,
    matched_skills: strList(obj.matched_skills),
    missing_skills: strList(obj.missing_skills),
    strengths: strList(obj.strengths, 10),
    concerns: strList(obj.concerns, 10),
    criteria,
    profile: parseCvProfile(obj.profile),
  };
}

const PLACEHOLDER = /^(null|none|n\/a|na|not (stated|provided|available|mentioned)|unknown|-+)$/i;

function cvText(v: unknown, max: number): string | null {
  if (v === null || v === undefined) return null;
  const raw = Array.isArray(v) ? v.map((x) => String(x ?? '').trim()).filter(Boolean).join('\n') : String(v);
  const t = raw.replace(/\r\n/g, '\n').trim();
  if (!t || PLACEHOLDER.test(t)) return null;
  return t.slice(0, max);
}

function cvUrl(v: unknown): string | null {
  const t = cvText(v, 300);
  if (!t) return null;
  const withScheme = /^https?:\/\//i.test(t) ? t : `https://${t.replace(/^\/+/, '')}`;
  try {
    const u = new URL(withScheme);
    if (!['http:', 'https:'].includes(u.protocol) || !u.hostname.includes('.')) return null;
    return u.toString();
  } catch {
    return null;
  }
}

/** zlib-inflates one PDF stream; null when it is not valid zlib data. */
async function inflate(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined') return null;
  try {
    const ds = new DecompressionStream('deflate');
    const writer = ds.writable.getWriter();
    const written = writer.write(bytes.slice()).then(() => writer.close());
    const [, out] = await Promise.all([written, new Response(ds.readable).arrayBuffer()]);
    return new Uint8Array(out);
  } catch {
    return null;
  }
}

/**
 * Web links in a CV: the targets of clickable links in a PDF (where "LinkedIn"
 * is often only the visible text) plus any URL written in the CV text.
 */
export async function findCvLinks(file: { bytes: Uint8Array; mime: string } | null, text: string | null): Promise<string[]> {
  const found: string[] = [];
  if (file && file.bytes[0] === 0x50 && file.bytes[1] === 0x4b) {
    // .docx: clickable links are relationships with an external target.
    const rels = await readZipEntry(file.bytes, 'word/_rels/document.xml.rels').catch(() => null);
    if (rels) {
      const xml = new TextDecoder('utf-8').decode(rels);
      for (const m of xml.matchAll(/<Relationship\b[^>]*>/g)) {
        if (!/TargetMode="External"/.test(m[0])) continue;
        const t = /Target="([^"]+)"/.exec(m[0]);
        if (t) found.push(t[1].replace(/&amp;/g, '&'));
      }
    }
  }
  if (file && (file.mime.includes('pdf') || file.bytes[0] === 0x25)) {
    const latin = (b: Uint8Array) => new TextDecoder('latin1').decode(b);
    const scan = (s: string) => {
      for (const m of s.matchAll(/\/URI\s*\(((?:\\.|[^\\)])*)\)/g)) found.push(m[1].replace(/\\(.)/g, '$1'));
    };
    const raw = latin(file.bytes);
    scan(raw);
    // Links can sit in compressed object streams.
    let inflated = 0;
    for (const m of raw.matchAll(/\/FlateDecode[^]*?stream\r?\n/g)) {
      if (inflated >= 60) break;
      const start = (m.index ?? 0) + m[0].length;
      let end = raw.indexOf('endstream', start);
      if (end < 0 || end - start > 2_000_000) continue;
      // The line break before "endstream" is not part of the data (and zlib rejects trailing bytes).
      while (end > start && (file.bytes[end - 1] === 0x0a || file.bytes[end - 1] === 0x0d)) end -= 1;
      const out = await inflate(file.bytes.subarray(start, end));
      inflated += 1;
      if (out) {
        const t = latin(out);
        if (t.includes('/URI')) scan(t);
      }
    }
  }
  if (text) {
    for (const m of text.matchAll(/\b(?:https?:\/\/)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s)<>"',;]*)?/gi)) {
      const v = m[0];
      if (v.includes('@') || /^\d/.test(v)) continue;
      if (/^(https?:\/\/|www\.)/i.test(v) || /(linkedin|github|behance|dribbble|gitlab)\.com/i.test(v)) found.push(v);
    }
  }
  return [...new Set(found.map((u) => cvUrl(u)).filter((u): u is string => Boolean(u)))];
}

const NOT_PORTFOLIO = /(linkedin\.com|mailto:|facebook\.com|instagram\.com|twitter\.com|x\.com|wa\.me|whatsapp|google\.com\/maps|credly\.com|coursera\.org|udemy\.com|cisco\.com|netacad|aws\.amazon|microsoft\.com|youtube\.com)/i;

/** Fills LinkedIn / portfolio from links found in the file when the AI found none. */
export function withCvLinks(profile: CvProfile | null, links: string[]): CvProfile | null {
  if (!links.length) return profile;
  const linkedin = links.find((u) => /linkedin\.com\/(in|pub)\//i.test(u)) ?? null;
  const portfolio = links.find((u) => !NOT_PORTFOLIO.test(u)) ?? null;
  if (!linkedin && !portfolio) return profile;
  const base: CvProfile = profile ?? { phone: null, address: null, education: null, experience: null, skills: [], linkedin_url: null, portfolio_url: null };
  return { ...base, linkedin_url: base.linkedin_url ?? linkedin, portfolio_url: base.portfolio_url ?? portfolio };
}

/**
 * Skills as short items: "Tools: Burp Suite, Nmap" becomes "Burp Suite",
 * "Nmap"; long sentences are dropped; duplicates removed (case-insensitive).
 */
function splitSkills(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out = new Map<string, string>();
  for (const item of raw) {
    const text = String(item ?? '');
    for (const segment of text.split(/[;\n]/)) {
      let withoutLabel = segment;
      for (let i = 0; i < 3 && /^\s*[^:,()]{2,40}:\s*/.test(withoutLabel); i += 1) withoutLabel = withoutLabel.replace(/^\s*[^:,()]{2,40}:\s*/, '');
      for (const part of withoutLabel.split(/,|\s\|\s|•/)) {
        const v = part.replace(/^[\s\-–•*]+|[\s.]+$/g, '').replace(/^(and|&)\s+/i, '');
        if (!v || v.length > 40 || PLACEHOLDER.test(v) || v.split(/\s+/).length > 6) continue;
        const key = v.toLowerCase();
        if (!out.has(key)) out.set(key, v);
      }
    }
  }
  return [...out.values()].slice(0, 25);
}

/** The CV details block of the model's answer, cleaned; null when it holds nothing. */
export function parseCvProfile(raw: unknown): CvProfile | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const languageSet = new Set(
    (Array.isArray(o.languages) ? o.languages : []).map((x) => String(x ?? '').trim().toLowerCase()).filter(Boolean),
  );
  const skills = splitSkills(o.skills).filter((x) => !languageSet.has(x.toLowerCase()));
  const list = (v: unknown, max: number, len = 200): string[] =>
    Array.isArray(v) ? [...new Set(v.map((x) => cvText(x, len)).filter((x): x is string => Boolean(x)))].slice(0, max) : [];
  const email = cvText(o.email, 200);
  const profile: CvProfile = {
    phone: cvText(o.phone, 40),
    address: cvText(o.address, 300),
    education: cvText(o.education, 1500),
    experience: cvText(o.experience, 2500),
    skills,
    linkedin_url: cvUrl(o.linkedin_url),
    portfolio_url: cvUrl(o.portfolio_url),
    email: email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email.toLowerCase() : null,
    projects: list(o.projects, 8),
    certifications: list(o.certifications, 10),
    languages: list(o.languages, 10, 40),
  };
  const empty = Object.values(profile).every((v) => v === null || (Array.isArray(v) && v.length === 0));
  return empty ? null : profile;
}

function buildScoringPrompt(input: AtsScoreInput): string {
  const qa = input.job.questions
    .map((q) => `- ${q.label}: ${input.candidate.answers[q.id] || '(not answered)'}`)
    .join('\n');
  const lines = [
    'You are an experienced technical and HR recruiter evaluating a candidate application for a specific job opening.',
    'Score fairly from 0 to 100 based on skills, experience, qualifications, education, and screening answers relative to the role requirements.',
    'Respond ONLY with valid JSON matching this exact shape (no markdown, no extra text):',
    '{"score":0,"summary":"","matched_skills":[""],"missing_skills":[""],"strengths":[""],"concerns":[""],"criteria":{"education":"meets|partial|not_met","experience":"meets|partial|not_met","technical_skills":"meets|partial|not_met","qualifications":"meets|partial|not_met","communication":"meets|partial|not_met","eligibility":"meets|partial|not_met"},"profile":{"email":null,"phone":null,"address":null,"education":null,"experience":null,"skills":[],"projects":[],"certifications":[],"languages":[],"linkedin_url":null,"portfolio_url":null}}',
    '"profile" is the candidate\'s own details copied from the CV only, for HR records: email address; phone number; address or city/country; education as one line per degree (degree, institution, years); experience as one line per job, internship or volunteer role (title, organisation, dates) — null if the CV lists none; skills as up to 20 short items (split groups like "Tools: A, B" into A and B); projects as up to 8 short project titles; certifications as up to 10 short names (with issuer); spoken languages; LinkedIn URL; portfolio, GitHub, Behance or personal website URL. Use null (or [] for lists) when the CV does not state it. Never guess or invent values.',
    '',
    '=== JOB OPENING ===',
    `Title: ${input.job.title}`,
    ...(input.job.department ? [`Department: ${input.job.department}`] : []),
    ...(input.job.experience_min_years !== null ? [`Experience required (years): ${input.job.experience_min_years}${input.job.experience_max_years ? ` - ${input.job.experience_max_years}` : '+'}`] : []),
    ...(input.job.skills.length ? [`Required skills: ${input.job.skills.join(', ')}`] : []),
    `Description:\n${input.job.description || '(not specified)'}`,
    ...(input.job.responsibilities ? [`Responsibilities:\n${input.job.responsibilities}`] : []),
    ...(input.job.qualifications ? [`Qualifications:\n${input.job.qualifications}`] : []),
    ...(qa ? [`Screening Q&A:\n${qa}`] : []),
    '',
    '=== CANDIDATE APPLICATION ===',
    `Name: ${input.candidate.full_name}`,
    ...(input.candidate.education ? [`Education: ${input.candidate.education}`] : []),
    ...(input.candidate.experience ? [`Experience summary: ${input.candidate.experience}`] : []),
    ...(input.candidate.skills.length ? [`Listed skills: ${input.candidate.skills.join(', ')}`] : []),
    ...(input.candidate.cover_letter ? [`Cover letter:\n${input.candidate.cover_letter}`] : []),
    '',
    input.cvText
      ? `=== EXTRACTED CV TEXT ===\n${input.cvText.slice(0, MAX_CV_TEXT_CHARS)}`
      : '=== CANDIDATE CV DOCUMENT ===\nSee the attached PDF CV document.',
  ];
  return lines.join('\n');
}

export function createAwsAtsProvider(cfg: AwsAtsConfig | null): AtsProvider {
  const f = cfg?.fetch ?? fetch;
  const sleep = cfg?.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const now = cfg?.now ?? (() => new Date());

  const configured = (): boolean =>
    Boolean(cfg?.accessKeyId && cfg?.secretAccessKey && (cfg?.bedrockRegion || cfg?.region));

  const creds = () => ({
    accessKeyId: cfg!.accessKeyId,
    secretAccessKey: cfg!.secretAccessKey,
  });

  async function textractCall(target: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> {
    const region = cfg!.region;
    const res = await signedAwsFetch({
      url: `https://textract.${region}.amazonaws.com/`,
      method: 'POST',
      service: 'textract',
      region,
      credentials: creds(),
      headers: {
        'Content-Type': 'application/x-amz-json-1.1',
        'X-Amz-Target': `Textract.${target}`,
      },
      body: JSON.stringify(payload),
      now: now(),
      fetch: f,
    });
    const text = await res.text();
    const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
    if (!res.ok) {
      const code = String(json.__type ?? json.code ?? res.status);
      const msg = String(json.Message ?? json.message ?? text.slice(0, 200));
      const err = new Error(`Textract ${target} failed (${code}): ${msg}`);
      (err as Error & { awsCode?: string }).awsCode = code;
      throw err;
    }
    return json;
  }

  async function extractPdfViaS3Textract(bytes: Uint8Array): Promise<string> {
    const bucket = cfg!.textractBucket!;
    const region = cfg!.region;
    const prefix = (cfg!.textractPrefix || 'hrms-textract-tmp/').replace(/^\/+|\/+$/g, '');
    const key = `${prefix}/${globalThis.crypto.randomUUID()}.pdf`;
    const s3Url = `https://${bucket}.s3.${region}.amazonaws.com/${key}`;

    const putRes = await signedAwsFetch({
      url: s3Url,
      method: 'PUT',
      service: 's3',
      region,
      credentials: creds(),
      headers: { 'Content-Type': 'application/pdf' },
      body: bytes,
      now: now(),
      fetch: f,
    });
    if (!putRes.ok) {
      throw new Error(`S3 upload for Textract failed (HTTP ${putRes.status}): ${(await putRes.text()).slice(0, 200)}`);
    }

    try {
      const start = await textractCall('StartDocumentTextDetection', {
        DocumentLocation: { S3Object: { Bucket: bucket, Name: key } },
      });
      const jobId = String(start.JobId ?? '');
      if (!jobId) throw new Error('Textract StartDocumentTextDetection did not return JobId.');

      for (let attempt = 0; attempt < 15; attempt += 1) {
        await sleep(Math.min(2000, 700 + attempt * 150));
        const firstPage = await textractCall('GetDocumentTextDetection', { JobId: jobId });
        const status = String(firstPage.JobStatus ?? '');
        if (status === 'IN_PROGRESS') continue;
        if (status !== 'SUCCEEDED') {
          throw new Error(`Textract async job ended with status ${status}: ${String(firstPage.StatusMessage ?? '')}`);
        }
        const blocks: Array<{ BlockType?: string; Text?: string }> = [
          ...((firstPage.Blocks as Array<{ BlockType?: string; Text?: string }>) ?? []),
        ];
        let nextToken = firstPage.NextToken ? String(firstPage.NextToken) : '';
        while (nextToken) {
          const page = await textractCall('GetDocumentTextDetection', { JobId: jobId, NextToken: nextToken });
          blocks.push(...((page.Blocks as Array<{ BlockType?: string; Text?: string }>) ?? []));
          nextToken = page.NextToken ? String(page.NextToken) : '';
        }
        return linesFromTextractBlocks(blocks);
      }
      throw new Error('Textract async job timed out waiting for completion.');
    } finally {
      await signedAwsFetch({
        url: s3Url,
        method: 'DELETE',
        service: 's3',
        region,
        credentials: creds(),
        now: now(),
        fetch: f,
      }).catch(() => undefined);
    }
  }

  return {
    configured,

    async extractCvText(input) {
      if (!configured()) throw new Error('AWS Textract / Bedrock credentials are not configured.');
      const lowerName = input.fileName.toLowerCase();
      const lowerMime = input.mime.toLowerCase();

      if (lowerMime.includes('wordprocessingml') || lowerName.endsWith('.docx')) {
        const text = await extractDocxText(input.bytes);
        if (!text) throw new Error('No readable text found inside the DOCX CV.');
        return { text, method: 'docx_xml' };
      }

      if (lowerMime === 'image/png' || lowerMime === 'image/jpeg' || lowerName.endsWith('.png') || lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg')) {
        const out = await textractCall('DetectDocumentText', { Document: { Bytes: toBase64(input.bytes) } });
        const text = linesFromTextractBlocks(out.Blocks as Array<{ BlockType?: string; Text?: string }>);
        if (!text) throw new Error('Amazon Textract extracted empty text from the image CV.');
        return { text, method: 'textract_sync', pageCount: 1 };
      }

      if (lowerMime === 'application/pdf' || lowerName.endsWith('.pdf')) {
        const pageCount = estimatePdfPageCount(input.bytes);
        if (pageCount > 1 && cfg?.textractBucket) {
          const text = await extractPdfViaS3Textract(input.bytes);
          if (text) return { text, method: 'textract_async_s3', pageCount };
        }
        if (pageCount <= 1) {
          try {
            const out = await textractCall('DetectDocumentText', { Document: { Bytes: toBase64(input.bytes) } });
            const text = linesFromTextractBlocks(out.Blocks as Array<{ BlockType?: string; Text?: string }>);
            if (text) return { text, method: 'textract_sync', pageCount: 1 };
          } catch (err) {
            const code = String((err as Error & { awsCode?: string }).awsCode ?? '');
            if (!code.includes('UnsupportedDocument')) throw err;
            if (cfg?.textractBucket) {
              const text = await extractPdfViaS3Textract(input.bytes);
              if (text) return { text, method: 'textract_async_s3', pageCount };
            }
          }
        }
        // Multi-page PDF without TEXTRACT_S3_BUCKET (or empty OCR): pass PDF directly to Nova Lite.
        return { text: null, usePdfWithNova: true, method: 'nova_lite_pdf', pageCount };
      }

      throw new Error(`Unsupported CV format (${input.mime || input.fileName}). Upload a PDF, DOCX, PNG, or JPEG.`);
    },

    async scoreCandidate(input) {
      if (!configured()) throw new Error('AWS Bedrock credentials are not configured.');
      const bedrockRegion = cfg!.bedrockRegion || cfg!.region;
      const modelId = bedrockInferenceModelId(cfg!.bedrockModelId || 'amazon.nova-lite-v1:0', bedrockRegion);
      const prompt = buildScoringPrompt(input);
      const content: Array<Record<string, unknown>> = [{ text: prompt }];
      if (!input.cvText && input.pdfBytes) {
        content.push({
          document: {
            format: 'pdf',
            name: 'candidate_cv',
            source: { bytes: toBase64(input.pdfBytes) },
          },
        });
      }

      const res = await signedAwsFetch({
        url: `https://bedrock-runtime.${bedrockRegion}.amazonaws.com/model/${encodeURIComponent(modelId)}/converse`,
        method: 'POST',
        service: 'bedrock',
        region: bedrockRegion,
        credentials: creds(),
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'user', content }],
          inferenceConfig: { temperature: 0, maxTokens: 1200 },
        }),
        now: now(),
        fetch: f,
      });
      const text = await res.text();
      if (!res.ok) {
        throw new Error(`Bedrock Nova Lite HTTP ${res.status}: ${text.slice(0, 300)}`);
      }
      const json = JSON.parse(text) as {
        output?: { message?: { content?: Array<{ text?: string }> } };
      };
      const modelText = (json.output?.message?.content ?? [])
        .map((c) => c.text ?? '')
        .join('\n')
        .trim();
      if (!modelText) throw new Error('Amazon Nova Lite returned an empty response.');
      const parsed = parseNovaJson(modelText);
      return {
        ...parsed,
        model_id: modelId,
        extraction_method: input.methodUsed ?? (input.cvText ? 'textract_sync' : 'nova_lite_pdf'),
      };
    },
  };
}

function isSafeExternalHttpsUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local')) return false;
    if (/^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(host)) return false;
    if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return false;
    if (host.startsWith('[') || host.includes(':')) return false;
    return true;
  } catch {
    return false;
  }
}

async function loadCvForApplication(ctx: HrContext, app: Application): Promise<{ bytes: Uint8Array; mime: string; fileName: string }> {
  if (app.cv_path) {
    const stored = await ctx.files.get(app.cv_path);
    if (!stored) throw new Error('Stored CV file could not be read.');
    return {
      bytes: stored.bytes,
      mime: app.cv_mime || stored.contentType || 'application/pdf',
      fileName: app.cv_file_name || 'cv.pdf',
    };
  }
  if (app.cv_url && isSafeExternalHttpsUrl(app.cv_url)) {
    const res = await fetch(app.cv_url, typeof AbortSignal !== 'undefined' && 'timeout' in AbortSignal ? { signal: AbortSignal.timeout(60_000) } : undefined);
    if (!res.ok) throw new Error(`Could not fetch legacy CV URL (HTTP ${res.status}).`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > MAX_CV_DOWNLOAD_BYTES) throw new Error('CV file exceeds 15 MB limit.');
    const pathName = new URL(app.cv_url).pathname.split('/').pop() || 'cv.pdf';
    return {
      bytes,
      mime: res.headers.get('content-type') || app.cv_mime || 'application/pdf',
      fileName: app.cv_file_name || pathName,
    };
  }
  throw new Error('No CV file or link is attached to this application.');
}

async function upsertAtsRecord(
  ctx: HrContext,
  applicationId: string,
  patch: Partial<Omit<ApplicationAts, 'id' | 'application_id' | 'created_at'>>,
): Promise<ApplicationAts> {
  const existing = (await ctx.repo.list<ApplicationAts>('hr_application_ats', { application_id: applicationId }))[0];
  const now = ctx.iso();
  if (existing) {
    return ctx.repo.update<ApplicationAts>('hr_application_ats', existing.id, { ...patch, updated_at: now });
  }
  return ctx.repo.insert<ApplicationAts>('hr_application_ats', {
    application_id: applicationId,
    ats_status: 'pending',
    score: null,
    threshold_used: 70,
    decision: null,
    matched_skills: [],
    missing_skills: [],
    analysis: null,
    extracted_text: null,
    provider_meta: null,
    error: null,
    processed_at: null,
    created_at: now,
    updated_at: now,
    ...patch,
  });
}

function formatScreeningNotes(score: number, threshold: number, out: AtsScoreOutput): string {
  const lines = [
    `AI CV Score: ${score}% (pass threshold: ${threshold}%)`,
    out.summary,
    ...(out.matched_skills.length ? [`Matched skills: ${out.matched_skills.join(', ')}`] : []),
    ...(out.missing_skills.length ? [`Missing skills: ${out.missing_skills.join(', ')}`] : []),
    ...(out.strengths.length ? [`Strengths: ${out.strengths.join('; ')}`] : []),
    ...(out.concerns.length ? [`Concerns: ${out.concerns.join('; ')}`] : []),
  ];
  return lines.join('\n').slice(0, 7900);
}

/** Reads the CV and asks the model for the score and the candidate's details. */
async function readAndScoreCv(ctx: HrContext, app: Application, job: JobOpening) {
  const ats = ctx.ats;
  if (!ats) throw new Error('CV screening is not configured.');
  const cv = await loadCvForApplication(ctx, app);
  const extracted = await ats.extractCvText(cv);
  const scored = await ats.scoreCandidate({
    job: {
      title: job.title,
      department: job.department ?? null,
      description: job.description ?? '',
      responsibilities: job.responsibilities ?? null,
      qualifications: job.qualifications ?? job.requirements ?? null,
      skills: job.skills ?? [],
      experience_min_years: job.experience_min_years ?? null,
      experience_max_years: job.experience_max_years ?? null,
      questions: (job.questions ?? []).map((q) => ({ id: q.id, label: q.label })),
    },
    candidate: {
      full_name: app.full_name,
      education: app.education ?? null,
      experience: app.experience ?? null,
      skills: app.skills ?? [],
      cover_letter: app.cover_letter ?? null,
      answers: app.answers ?? {},
    },
    cvText: extracted.text,
    pdfBytes: extracted.usePdfWithNova ? cv.bytes : null,
    methodUsed: extracted.method,
  });
  return { cv, extracted, scored };
}

/**
 * Runs Textract extraction + Nova Lite scoring on a single application, records
 * the result in `hr_application_ats`, populates HR Screening, and automates
 * shortlisting (>= threshold) + interview-round email while keeping < threshold
 * ready for HR 1-click rejection (or auto-reject when enabled in Settings).
 */
export async function runCvScreening(
  ctx: HrContext,
  applicationId: string,
  opts: { force?: boolean; triggerSource: 'intake' | 'cron' | 'manual' } = { triggerSource: 'intake' },
): Promise<ApplicationAts | null> {
  if (!ctx.ats?.configured()) {
    if (opts.triggerSource === 'manual') {
      throw new HrError(503, 'ATS_NOT_CONFIGURED', 'Amazon Textract / Bedrock Nova Lite credentials are not configured.');
    }
    return null;
  }

  const settings = await ctx.settings();
  if (!settings.ats_enabled && opts.triggerSource !== 'manual') return null;

  const existing = (await ctx.repo.list<ApplicationAts>('hr_application_ats', { application_id: applicationId }))[0];
  if (!opts.force && existing && ['scored', 'processing', 'skipped'].includes(existing.ats_status)) {
    return existing;
  }

  let app = await ctx.repo.get<Application>('career_applications', applicationId);
  if (!app) return null;
  if (!opts.force && app.source === 'legacy') {
    return upsertAtsRecord(ctx, app.id, { ats_status: 'skipped', threshold_used: settings.ats_pass_threshold });
  }

  const job = await ctx.repo.get<JobOpening>('careers', app.career_id);
  if (!job) return null;

  const threshold = settings.ats_pass_threshold ?? 70;
  await upsertAtsRecord(ctx, app.id, { ats_status: 'processing', threshold_used: threshold, error: null });

  try {
    const { cv, extracted, scored } = await readAndScoreCv(ctx, app, job);

    const decision: 'suitable' | 'unsuitable' = scored.score >= threshold ? 'suitable' : 'unsuitable';
    const atsRecord = await upsertAtsRecord(ctx, app.id, {
      ats_status: 'scored',
      score: scored.score,
      threshold_used: threshold,
      decision,
      matched_skills: scored.matched_skills,
      missing_skills: scored.missing_skills,
      analysis: {
        summary: scored.summary,
        strengths: scored.strengths,
        concerns: scored.concerns,
        criteria: scored.criteria,
        profile: withCvLinks(scored.profile ?? null, await findCvLinks(cv, extracted.text).catch(() => [])),
      },
      extracted_text: extracted.text ? extracted.text.slice(0, 80_000) : null,
      provider_meta: {
        extraction_method: scored.extraction_method,
        model_id: scored.model_id,
        ...(extracted.pageCount ? { page_count: extracted.pageCount } : {}),
      },
      error: null,
      processed_at: ctx.iso(),
    });

    // Only mutate pipeline status when candidate is still in early intake/screening stages.
    app = (await ctx.repo.get<Application>('career_applications', app.id))!;
    if (app.pipeline_status === 'applied' || app.pipeline_status === 'under_screening') {
      if (app.pipeline_status === 'applied') {
        app = await ctx.transition(app, 'under_screening', 'Moved to HR screening (AI CV scan)', {
          data: { score: scored.score, threshold },
        });
      }

      const screening: Screening = {
        decision,
        criteria: scored.criteria,
        notes: formatScreeningNotes(scored.score, threshold, scored),
        by_id: ctx.actor.profile_id,
        by_name: 'ATS (Amazon Nova Lite)',
        at: ctx.iso(),
      };
      app = await ctx.repo.update<Application>(
        'career_applications',
        app.id,
        { screening, updated_at: ctx.iso() },
        app.version,
      );
      await ctx.event(app, 'screening', `AI CV screening: ${scored.score}% (${decision === 'suitable' ? 'Suitable' : 'Not suitable'})`, {
        reason: scored.summary,
        data: { score: scored.score, threshold, model: scored.model_id, extraction: scored.extraction_method },
      });

      if (decision === 'suitable') {
        app = await ctx.transition(app, 'shortlisted', `Shortlisted automatically (AI CV score ${scored.score}% >= ${threshold}%)`, {
          data: { score: scored.score, threshold },
        });
        if (app.hiring_manager_id) {
          await ctx.notify(
            [app.hiring_manager_id],
            'hr.application.shortlisted',
            `Shortlisted (AI ${scored.score}%): ${app.full_name}`,
            app.application_code,
            `/hr/recruitment/applications/${app.id}`,
          );
        }
        if (settings.ats_auto_shortlist_email) {
          const msg = await ctx.sendEmail({
            key: 'application_shortlisted',
            to: app.email,
            applicationId: app.id,
            ctx: {
              company_name: settings.company_name,
              candidate_name: app.full_name,
              job_title: job.title,
              position: job.title,
              application_code: app.application_code ?? '',
            },
          });
          await ctx.event(app, 'email', `Interview-round email sent (${msg.status})`, {
            data: { message_id: msg.id, template: 'application_shortlisted', status: msg.status },
          });
        }
      } else if (settings.ats_auto_reject_email) {
        const internalReason = `Automated CV screening score ${scored.score}% below ${threshold}% threshold.`;
        app = await ctx.transition(app, 'rejected', `Rejected automatically (AI CV score ${scored.score}% < ${threshold}%)`, {
          reason: internalReason,
          patch: { rejection_reason: internalReason, on_hold_from: null },
        });
        const msg = await ctx.sendEmail({
          key: 'rejection',
          to: app.email,
          applicationId: app.id,
          ctx: {
            company_name: settings.company_name,
            candidate_name: app.full_name,
            job_title: job.title,
            position: job.title,
            application_code: app.application_code ?? '',
          },
        });
        await ctx.event(app, 'email', `Automated rejection email (${msg.status})`, {
          data: { message_id: msg.id, template: 'rejection', status: msg.status },
        });
      } else {
        const hrIds = await ctx.hrTeamIds();
        await ctx.notify(
          [...hrIds, app.recruiter_id],
          'hr.application.ats_review',
          `CV scored ${scored.score}% (below ${threshold}%): ${app.full_name}`,
          `${job.title} · Ready for 1-click reject & email`,
          `/hr/recruitment/applications/${app.id}`,
        );
      }
    }

    return atsRecord;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'CV scan failed.';
    const failed = await upsertAtsRecord(ctx, app.id, {
      ats_status: 'failed',
      error: message.slice(0, 1000),
      processed_at: ctx.iso(),
    });
    // Never auto-reject on a Textract/Nova failure: leave in screening for manual HR review.
    app = (await ctx.repo.get<Application>('career_applications', app.id))!;
    if (app.pipeline_status === 'applied') {
      await ctx.transition(app, 'under_screening', 'Moved to HR screening (AI CV scan failed — manual review needed)', {
        reason: message.slice(0, 500),
      });
    } else {
      await ctx.event(app, 'screening', 'AI CV scan failed — manual review required', { reason: message.slice(0, 500) });
    }
    const hrIds = await ctx.hrTeamIds();
    await ctx.notify(
      [...hrIds, app.recruiter_id],
      'hr.application.ats_failed',
      `CV scan failed: ${app.full_name}`,
      message.slice(0, 140),
      `/hr/recruitment/applications/${app.id}`,
    );
    if (opts.triggerSource === 'manual') throw new HrError(502, 'ATS_SCAN_FAILED', message);
    return failed;
  }
}

export async function manualScanCv(ctx: HrContext, applicationId: string): Promise<ApplicationAts> {
  const roles = await ctx.roles();
  ensure(roles.isRecruiter, 'Only the HR team can run CV screening.');
  await loadApp(ctx, applicationId);
  const res = await runCvScreening(ctx, applicationId, { force: true, triggerSource: 'manual' });
  if (!res) throw conflict('CV screening could not be started.');
  return res;
}

export async function processPendingCvScreening(ctx: HrContext, limit = 10): Promise<number> {
  if (!ctx.ats?.configured()) return 0;
  const settings = await ctx.settings();
  if (!settings.ats_enabled) return 0;
  const [apps, atsRows] = await Promise.all([
    ctx.repo.list<Application>('career_applications'),
    ctx.repo.list<ApplicationAts>('hr_application_ats'),
  ]);
  const byApp = new Map(atsRows.map((r) => [r.application_id, r]));
  const queue = apps
    .filter((a) => {
      if (a.source === 'legacy') return false;
      if (a.pipeline_status !== 'applied') return false;
      const existing = byApp.get(a.id);
      return !existing || existing.ats_status === 'pending';
    })
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
    .slice(0, limit);

  let processed = 0;
  for (const app of queue) {
    const out = await runCvScreening(ctx, app.id, { force: false, triggerSource: 'cron' });
    if (out) processed += 1;
  }
  // Scans made before CV details were read: fill the details in, a few per run.
  const appsById = new Map(apps.map((a) => [a.id, a]));
  const backfill = atsRows
    .filter(
      (r) =>
        r.ats_status === 'scored' &&
        r.analysis &&
        // never read, or read before projects/certifications were captured
        (!('profile' in r.analysis) || (r.analysis.profile && !('projects' in r.analysis.profile))) &&
        appsById.get(r.application_id)?.source !== 'legacy',
    )
    .slice(0, 3);
  for (const row of backfill) {
    if (await refreshCvDetails(ctx, row.application_id).catch(() => false)) processed += 1;
  }
  return processed;
}

/**
 * Re-reads only the candidate's details from the CV for an earlier scan. The
 * score, decision and pipeline status are left exactly as they were.
 */
export async function refreshCvDetails(ctx: HrContext, applicationId: string): Promise<boolean> {
  if (!ctx.ats?.configured()) return false;
  const row = (await ctx.repo.list<ApplicationAts>('hr_application_ats', { application_id: applicationId }))[0];
  const app = await ctx.repo.get<Application>('career_applications', applicationId);
  if (!row || !row.analysis || !app) return false;
  const job = await ctx.repo.get<JobOpening>('careers', app.career_id);
  if (!job) return false;
  let profile: CvProfile | null = null;
  try {
    const { cv, extracted, scored } = await readAndScoreCv(ctx, app, job);
    profile = withCvLinks(scored.profile ?? null, await findCvLinks(cv, extracted.text).catch(() => []));
  } catch (err) {
    console.warn('[hrms ats] could not read CV details:', err instanceof Error ? err.message : err);
  }
  // Stored even when null, so the same CV is not read again on every run.
  await ctx.repo.update<ApplicationAts>('hr_application_ats', row.id, { analysis: { ...row.analysis, profile }, updated_at: ctx.iso() });
  return Boolean(profile);
}
