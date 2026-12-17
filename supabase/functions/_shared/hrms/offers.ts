/**
 * HRMS — offer letters.
 *
 *   draft ─submit─▶ pending_approval ─approve─▶ approved ─send─▶ sent ─▶ accepted | declined | expired
 *                         └─return to draft◀─┘
 * (when offers_require_approval is off, submit goes straight to approved)
 *
 * Sending moves the candidate Selected → Offer Sent; the candidate's answer
 * (secure link, or recorded by HR) moves them to Offer Accepted / Offer Declined.
 * The response token is emailed once and stored only as a SHA-256 hash.
 */
import type { HrContext } from './context.ts';
import { readCompensation } from './decisions.ts';
import { formatDateLong, toBase64 } from './format.ts';
import { readUpload } from './intake.ts';
import { normalizeJob } from './jobs.ts';
import { renderOfferPdf } from './offerPdf.ts';
import { ensure, isHiringManagerOf } from './policy.ts';
import { loadApp, requireAccess } from './recruitment.ts';
import { fields } from './validate.ts';
import {
  conflict,
  EMPLOYMENT_TYPES,
  HrError,
  notFound,
  type Application,
  type Designation,
  type HiringDecision,
  type JobOpening,
  type Offer,
  type OfferDetails,
} from './types.ts';

const OPEN_OFFER: Offer['status'][] = ['draft', 'pending_approval', 'approved', 'sent', 'accepted'];

type PublicOffer = Omit<Offer, 'response_token_hash'>;
const strip = (o: Offer): PublicOffer => {
  const { response_token_hash: _h, ...rest } = o;
  return rest;
};

async function loadOffer(ctx: HrContext, id: string): Promise<Offer> {
  const o = await ctx.repo.get<Offer>('hr_offers', id);
  if (!o) throw notFound('The offer');
  return o;
}

async function requireRecruiter(ctx: HrContext): Promise<void> {
  const roles = await ctx.roles();
  ensure(roles.isRecruiter, 'Only the HR team can prepare and send offers.');
}

/** Pre-filled draft values from the opening, the approved compensation and settings. */
export async function offerDefaults(ctx: HrContext, appId: string): Promise<Partial<OfferDetails>> {
  await requireRecruiter(ctx);
  const app = await loadApp(ctx, appId);
  const jobRow = await ctx.repo.get<JobOpening>('careers', app.career_id);
  const job = jobRow ? normalizeJob(jobRow) : null;
  const designation = job?.designation_id ? await ctx.repo.get<Designation>('hr_designations', job.designation_id) : null;
  const submission = (await ctx.repo.list<HiringDecision>('hr_hiring_decisions', { application_id: app.id }))
    .filter((d) => d.proposed_compensation)
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  const hm = await ctx.profile(app.hiring_manager_id);
  const settings = await ctx.settings();
  const expiry = new Date(Date.parse(`${ctx.today()}T00:00:00Z`) + 7 * 86400_000).toISOString().slice(0, 10);
  return {
    company_name: settings.company_name,
    candidate_name: app.full_name,
    position: job?.title ?? '',
    department: job?.department ?? '',
    designation: designation?.name ?? job?.title ?? '',
    employment_type: job?.employment_type ?? 'full_time',
    reporting_manager: hm?.full_name ?? '',
    currency: submission?.proposed_compensation?.currency ?? 'NPR',
    basic_salary: submission?.proposed_compensation?.basic_salary ?? 0,
    allowances: submission?.proposed_compensation?.allowances ?? [],
    benefits: job?.benefits ?? '',
    working_schedule: 'Sunday to Friday, 9:00 AM – 6:00 PM (Nepal Time)',
    probation_months: 3,
    terms:
      'This offer is subject to satisfactory verification of your documents and references. Employment is governed by the Labour Act, 2074 of Nepal and the company policies in force. Either party may end employment during probation with the notice required by law.',
    expiry_date: expiry,
    signatory_name: '',
    signatory_title: 'Human Resources Manager',
  };
}

function readDetails(body: unknown, today: string): OfferDetails {
  const f = fields(body);
  const d = {
    company_name: f.requiredText('company_name', 'Company name', 150),
    candidate_name: f.requiredText('candidate_name', 'Candidate name', 150),
    position: f.requiredText('position', 'Position', 150),
    department: f.requiredText('department', 'Department', 150),
    designation: f.requiredText('designation', 'Designation', 150),
    employment_type: f.oneOf('employment_type', EMPLOYMENT_TYPES, { required: true, label: 'Employment type' })!,
    reporting_manager: f.requiredText('reporting_manager', 'Reporting manager', 150),
    joining_date: f.date('joining_date', { required: true, label: 'Joining date' })!,
    benefits: f.text('benefits', { max: 5000 }) ?? '',
    working_schedule: f.requiredText('working_schedule', 'Working schedule', 300),
    probation_months: f.number('probation_months', { required: true, min: 0, max: 24, int: true, label: 'Probation period' })!,
    terms: f.requiredText('terms', 'Terms and conditions', 10000),
    expiry_date: f.date('expiry_date', { required: true, label: 'Offer expiry date' })!,
    signatory_name: f.requiredText('signatory_name', 'Authorized signatory', 150),
    signatory_title: f.requiredText('signatory_title', 'Signatory title', 150),
  };
  if (d.expiry_date && d.expiry_date < today) f.addError('expiry_date', 'The expiry date must be today or later.');
  if (d.joining_date && d.joining_date < today) f.addError('joining_date', 'The joining date must be today or later.');
  f.done();
  const comp = readCompensation(body, true)!;
  return { ...d, currency: comp.currency, basic_salary: comp.basic_salary, allowances: comp.allowances };
}

export async function createOffer(ctx: HrContext, appId: string, body: unknown): Promise<PublicOffer> {
  await requireRecruiter(ctx);
  const app = await loadApp(ctx, appId);
  if (app.pipeline_status !== 'selected') throw conflict('An offer can only be prepared for a selected candidate.');
  const existing = await ctx.repo.list<Offer>('hr_offers', { application_id: app.id });
  if (existing.some((o) => OPEN_OFFER.includes(o.status))) throw conflict('This candidate already has an open offer.', 'OFFER_EXISTS');
  const details = readDetails(body, ctx.today());
  const offer = await ctx.repo.insert<Offer>('hr_offers', {
    offer_code: await ctx.code('OFF', 'offer'),
    application_id: app.id,
    status: 'draft',
    details,
    approved_by_id: null,
    approved_by_name: null,
    approved_at: null,
    sent_at: null,
    responded_at: null,
    response_note: null,
    response_channel: null,
    response_recorded_by: null,
    response_token_hash: null,
    pdf_path: null,
    signed_document_path: null,
    created_by: ctx.actor.profile_id,
    created_at: ctx.iso(),
    updated_at: ctx.iso(),
  });
  await ctx.event(app, 'offer', `Offer ${offer.offer_code} drafted`, { data: { offer_id: offer.id } });
  return strip(offer);
}

export async function updateOffer(ctx: HrContext, id: string, body: unknown): Promise<PublicOffer> {
  await requireRecruiter(ctx);
  const offer = await loadOffer(ctx, id);
  if (offer.status !== 'draft') throw conflict('Only a draft offer can be edited. Return it to draft first.');
  const details = readDetails(body, ctx.today());
  const v = fields(body).number('version', { int: true, min: 1 }) ?? offer.version;
  return strip(await ctx.repo.update<Offer>('hr_offers', id, { details, updated_at: ctx.iso() }, v));
}

export async function previewOfferPdf(ctx: HrContext, id: string): Promise<{ file_name: string; data: string }> {
  const offer = await loadOffer(ctx, id);
  const app = await loadApp(ctx, offer.application_id);
  const access = await requireAccess(ctx, app);
  ensure(access !== 'interviewer', 'Interviewers cannot see offers.');
  const bytes = await renderOfferPdf(offer.details, offer.offer_code, offer.sent_at?.slice(0, 10) ?? ctx.today());
  return { file_name: `${offer.offer_code}.pdf`, data: toBase64(bytes) };
}

export async function offerWorkflow(ctx: HrContext, id: string, body: unknown): Promise<PublicOffer> {
  const f = fields(body);
  const action = f.oneOf('action', ['submit', 'approve', 'return_to_draft', 'withdraw', 'send', 'record_response', 'mark_expired'] as const, {
    required: true,
    label: 'Action',
  });
  const comments = f.text('comments', { max: 4000 });
  f.done();
  const roles = await ctx.roles();
  let offer = await loadOffer(ctx, id);
  let app = await loadApp(ctx, offer.application_id);
  const settings = await ctx.settings();

  switch (action) {
    case 'submit': {
      await requireRecruiter(ctx);
      if (offer.status !== 'draft') throw conflict('Only a draft offer can be submitted.');
      const next = settings.offers_require_approval ? 'pending_approval' : 'approved';
      offer = await ctx.repo.update<Offer>('hr_offers', id, { status: next, updated_at: ctx.iso() }, offer.version);
      await ctx.event(app, 'offer', next === 'approved' ? `Offer ${offer.offer_code} ready to send` : `Offer ${offer.offer_code} sent for approval`);
      if (next === 'pending_approval') {
        const grants = await ctx.repo.list<{ profile_id: string; role: string }>('hr_role_grants');
        const approverIds = (await ctx.directory())
          .filter((p) => p.status === 'active' && (p.org_role === 'admin' || grants.some((g) => g.profile_id === p.id && g.role === 'final_approver')))
          .map((p) => p.id);
        await ctx.notify(approverIds, 'hr.offer.approval', `Offer approval: ${app.full_name}`, offer.offer_code, `/hr/recruitment/approvals`);
      }
      break;
    }
    case 'approve': {
      ensure(roles.isFinalApprover, 'Only authorized management can approve offers.');
      if (offer.status !== 'pending_approval') throw conflict('This offer is not awaiting approval.');
      offer = await ctx.repo.update<Offer>(
        'hr_offers',
        id,
        { status: 'approved', approved_by_id: ctx.actor.profile_id, approved_by_name: await ctx.actorName(), approved_at: ctx.iso(), updated_at: ctx.iso() },
        offer.version,
      );
      await ctx.event(app, 'offer', `Offer ${offer.offer_code} approved`, { reason: comments });
      await ctx.notify([offer.created_by], 'hr.offer.approved', `Offer approved: ${app.full_name}`, offer.offer_code, `/hr/recruitment/applications/${app.id}`);
      break;
    }
    case 'return_to_draft': {
      const canApprove = roles.isFinalApprover && offer.status === 'pending_approval';
      ensure(roles.isRecruiter || canApprove, 'You cannot change this offer.');
      if (!['pending_approval', 'approved'].includes(offer.status)) throw conflict('Only an unsent offer can go back to draft.');
      if (!comments) throw new HrError(422, 'VALIDATION', 'Say what needs to change.', { fields: { comments: 'Required.' } });
      offer = await ctx.repo.update<Offer>('hr_offers', id, { status: 'draft', approved_by_id: null, approved_by_name: null, approved_at: null, updated_at: ctx.iso() }, offer.version);
      await ctx.event(app, 'offer', `Offer ${offer.offer_code} returned to draft`, { reason: comments });
      await ctx.notify([offer.created_by], 'hr.offer.returned', `Offer returned: ${app.full_name}`, comments, `/hr/recruitment/applications/${app.id}`);
      break;
    }
    case 'withdraw': {
      ensure(roles.isHrAdmin, 'Only an HR administrator can withdraw an offer.');
      if (!['draft', 'pending_approval', 'approved'].includes(offer.status)) throw conflict('A sent offer cannot be withdrawn; record the candidate’s response instead.');
      if (!comments) throw new HrError(422, 'VALIDATION', 'Give a reason.', { fields: { comments: 'Required.' } });
      offer = await ctx.repo.update<Offer>('hr_offers', id, { status: 'withdrawn', updated_at: ctx.iso() }, offer.version);
      await ctx.event(app, 'offer', `Offer ${offer.offer_code} withdrawn`, { reason: comments });
      break;
    }
    case 'send':
      return sendOffer(ctx, offer, app, body);
    case 'record_response': {
      await requireRecruiter(ctx);
      const g = fields(body);
      const response = g.oneOf('response', ['accepted', 'declined'] as const, { required: true, label: 'Response' });
      g.done();
      if (!comments) throw new HrError(422, 'VALIDATION', 'Note how the response was received.', { fields: { comments: 'Required (e.g. "Signed copy received by email").' } });
      return applyResponse(ctx, offer, app, response!, comments, 'manual');
    }
    case 'mark_expired': {
      await requireRecruiter(ctx);
      if (offer.status !== 'sent') throw conflict('Only a sent offer can expire.');
      return expireOne(ctx, offer, app);
    }
  }
  return strip(offer);
}

async function sendOffer(ctx: HrContext, offer: Offer, app: Application, body: unknown): Promise<PublicOffer> {
  await requireRecruiter(ctx);
  if (offer.status === 'draft') {
    // With approval switched off in Settings, a draft is sent in one step.
    if ((await ctx.settings()).offers_require_approval) {
      throw conflict('Offer letters need management approval first: click "Submit for approval", or turn approval off in Recruitment → Settings.');
    }
    offer = await ctx.repo.update<Offer>('hr_offers', offer.id, { status: 'approved', updated_at: ctx.iso() }, offer.version);
    await ctx.event(app, 'offer', `Offer ${offer.offer_code} ready to send (no approval required)`);
  }
  if (offer.status !== 'approved') throw conflict('Only an approved offer can be sent.');
  if (app.pipeline_status !== 'selected') throw conflict('The candidate must be in "Selected" to receive an offer.');
  if (offer.details.expiry_date < ctx.today()) throw conflict('The offer expiry date has passed. Return it to draft and set a new date.');
  const settings = await ctx.settings();
  const token = ctx.randomHex(32);
  const sentOn = ctx.today();
  const pdf = await renderOfferPdf(offer.details, offer.offer_code, sentOn);
  const pdfPath = `offers/${app.id}/${offer.offer_code}.pdf`;
  await ctx.files.put(pdfPath, pdf, 'application/pdf');
  const updated = await ctx.repo.update<Offer>(
    'hr_offers',
    offer.id,
    { status: 'sent', sent_at: ctx.iso(), pdf_path: pdfPath, response_token_hash: await ctx.sha256Hex(token), updated_at: ctx.iso() },
    offer.version,
  );
  app = await ctx.transition(app, 'offer_sent', `Offer ${offer.offer_code} sent`, { data: { offer_id: offer.id } });
  const override = (body as Record<string, unknown>)?.email as { subject?: string; body?: string } | undefined;
  const link = `${settings.portal_url.replace(/\/+$/, '')}/offer/${token}`;
  await ctx.sendEmail({
    key: 'offer_letter',
    to: app.email,
    applicationId: app.id,
    override: override?.subject && override?.body ? { subject: String(override.subject), body: String(override.body) } : null,
    ctx: {
      company_name: settings.company_name,
      candidate_name: app.full_name,
      position: offer.details.position,
      job_title: offer.details.position,
      offer_expiry: formatDateLong(offer.details.expiry_date),
      offer_link: link,
      joining_date: formatDateLong(offer.details.joining_date),
      application_code: app.application_code ?? '',
    },
    attachments: [{ filename: `${offer.offer_code}.pdf`, content: pdf }],
  });
  return strip(updated);
}

async function applyResponse(
  ctx: HrContext,
  offer: Offer,
  app: Application,
  response: 'accepted' | 'declined',
  note: string,
  channel: 'candidate_link' | 'manual',
): Promise<PublicOffer> {
  if (offer.status !== 'sent') throw conflict('This offer is not awaiting a response.', 'OFFER_NOT_OPEN');
  const updated = await ctx.repo.update<Offer>(
    'hr_offers',
    offer.id,
    {
      status: response,
      responded_at: ctx.iso(),
      response_note: note,
      response_channel: channel,
      response_recorded_by: channel === 'manual' ? await ctx.actorName() : null,
      updated_at: ctx.iso(),
    },
    offer.version,
  );
  const settings = await ctx.settings();
  if (response === 'accepted') {
    await ctx.transition(app, 'offer_accepted', channel === 'manual' ? 'Offer acceptance recorded by HR' : 'Candidate accepted the offer', { reason: note });
    await ctx.sendEmail({
      key: 'offer_acceptance_ack',
      to: app.email,
      applicationId: app.id,
      ctx: { company_name: settings.company_name, candidate_name: app.full_name, position: offer.details.position, joining_date: formatDateLong(offer.details.joining_date) },
    });
  } else {
    await ctx.transition(app, 'offer_declined', channel === 'manual' ? 'Offer decline recorded by HR' : 'Candidate declined the offer', { reason: note });
  }
  const notifyIds = new Set(await ctx.hrTeamIds());
  if (app.hiring_manager_id) notifyIds.add(app.hiring_manager_id);
  await ctx.notify(notifyIds, `hr.offer.${response}`, `Offer ${response}: ${app.full_name}`, offer.details.position, `/hr/recruitment/applications/${app.id}`);
  return strip(updated);
}

async function expireOne(ctx: HrContext, offer: Offer, app: Application): Promise<PublicOffer> {
  const updated = await ctx.repo.update<Offer>('hr_offers', offer.id, { status: 'expired', updated_at: ctx.iso() }, offer.version);
  await ctx.transition(app, 'offer_declined', `Offer ${offer.offer_code} expired without a response`, { reason: 'Offer expired' });
  return strip(updated);
}

/** Scheduled: expire sent offers whose expiry date has passed. */
export async function expireOffers(ctx: HrContext): Promise<number> {
  let n = 0;
  for (const o of await ctx.repo.list<Offer>('hr_offers', { status: 'sent' })) {
    if (o.details.expiry_date < ctx.today()) {
      await expireOne(ctx, o, await loadApp(ctx, o.application_id));
      n += 1;
    }
  }
  return n;
}

/** HR administrator: after a decline/expiry, open the way for a revised offer. */
export async function reviseAfterDecline(ctx: HrContext, appId: string, body: unknown): Promise<void> {
  const roles = await ctx.roles();
  ensure(roles.isHrAdmin, 'Only an HR administrator can reopen the offer stage.');
  const f = fields(body);
  const reason = f.requiredText('reason', 'A reason', 2000);
  f.done();
  const app = await loadApp(ctx, appId);
  await ctx.transition(app, 'selected', 'Offer stage reopened for a revised offer', { reason });
}

export async function getOfferDocument(ctx: HrContext, id: string, which: 'offer' | 'signed'): Promise<{ url: string }> {
  const offer = await loadOffer(ctx, id);
  const app = await loadApp(ctx, offer.application_id);
  const roles = await ctx.roles();
  ensure(roles.isRecruiter || roles.isFinalApprover || isHiringManagerOf(ctx.actor, app), 'You cannot open this document.');
  const path = which === 'offer' ? offer.pdf_path : offer.signed_document_path;
  if (!path) throw notFound('The document');
  return { url: await ctx.files.signedUrl(path, 300) };
}

export async function uploadSignedOffer(ctx: HrContext, id: string, body: unknown): Promise<PublicOffer> {
  await requireRecruiter(ctx);
  const offer = await loadOffer(ctx, id);
  if (!['sent', 'accepted'].includes(offer.status)) throw conflict('Upload the signed copy once the offer has been sent.');
  const file = readUpload((body as Record<string, unknown>)?.file, { 'application/pdf': { ext: 'pdf', magic: [0x25, 0x50, 0x44, 0x46] } }, 10 * 1024 * 1024, 'Signed offer');
  const path = `offers/${offer.application_id}/${offer.offer_code}-signed-${ctx.randomHex(4)}.pdf`;
  await ctx.files.put(path, file.bytes, file.type);
  const app = await loadApp(ctx, offer.application_id);
  const updated = await ctx.repo.update<Offer>('hr_offers', id, { signed_document_path: path, updated_at: ctx.iso() }, offer.version);
  await ctx.event(app, 'offer', `Signed offer ${offer.offer_code} stored`);
  return strip(updated);
}

// ---------------------------------------------------------------------------
// Candidate-facing (secure link, no sign-in)
// ---------------------------------------------------------------------------

async function offerByToken(ctx: HrContext, token: string): Promise<Offer> {
  if (!/^[a-f0-9]{64}$/.test(token)) throw notFound('This offer link');
  const hash = await ctx.sha256Hex(token);
  const offer = (await ctx.repo.list<Offer>('hr_offers', { response_token_hash: hash }))[0];
  if (!offer) throw notFound('This offer link');
  return offer;
}

export interface CandidateOfferView {
  offer_code: string;
  status: Offer['status'];
  details: OfferDetails;
  expired: boolean;
}

export async function publicGetOffer(ctx: HrContext, token: string): Promise<CandidateOfferView & { pdf: string }> {
  const offer = await offerByToken(ctx, token);
  const pdf = offer.pdf_path ? await ctx.files.get(offer.pdf_path) : null;
  return {
    offer_code: offer.offer_code,
    status: offer.status,
    details: offer.details,
    expired: offer.details.expiry_date < ctx.today(),
    pdf: pdf ? toBase64(pdf.bytes) : '',
  };
}

export async function publicRespond(ctx: HrContext, token: string, body: unknown): Promise<{ status: Offer['status'] }> {
  const offer = await offerByToken(ctx, token);
  const app = await loadApp(ctx, offer.application_id);
  if (offer.status !== 'sent') throw conflict('This offer has already been answered or is no longer open.', 'OFFER_NOT_OPEN');
  if (offer.details.expiry_date < ctx.today()) {
    // Recorded (not thrown) so the expiry survives the request transaction.
    await expireOne(ctx, offer, app);
    return { status: 'expired' };
  }
  const f = fields(body);
  const response = f.oneOf('response', ['accepted', 'declined'] as const, { required: true, label: 'Response' });
  const signature = f.requiredText('full_name', 'Your full name', 150);
  const note = f.text('note', { max: 2000 });
  f.done();
  if (response === 'accepted' && signature.trim().toLowerCase() !== offer.details.candidate_name.trim().toLowerCase()) {
    throw new HrError(422, 'VALIDATION', 'Type your full name exactly as it appears on the offer.', { fields: { full_name: `Type "${offer.details.candidate_name}".` } });
  }
  const recorded = `${response === 'accepted' ? 'Accepted' : 'Declined'} online by "${signature}"${note ? ` — ${note}` : ''}`;
  const out = await applyResponse(ctx, offer, app, response!, recorded, 'candidate_link');
  return { status: out.status };
}
