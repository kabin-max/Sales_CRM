/**
 * HRMS — keep the public careers page in step with Recruitment job openings.
 *
 * Until the `hrms` Edge Function is deployed to the shared project, job
 * openings are saved by the dev middleware into local files, which the public
 * site cannot see. This copies each saved job into the shared `careers` table
 * the same way Digo-CMS / Marketing → Careers do (cmsService.saveCareer), using
 * only the columns those editors write, so it works on the live table as-is.
 *
 * With the Edge Function live (transport 'function') the backend writes
 * `careers` itself, and in tests nothing is sent anywhere.
 */
import { cmsService } from '@/lib/cmsService';
import type { JobOpening } from '../../../supabase/functions/_shared/hrms/types.ts';
import { defaultHrTransport } from './availability';

const WORK_ARRANGEMENT: Record<string, string> = { onsite: 'On-site', hybrid: 'Hybrid', remote: 'Remote' };

function section(heading: string, body: string | null | undefined): string {
  const text = (body ?? '').trim();
  return text ? `${heading}\n${text}` : '';
}

function joinSections(...parts: string[]): string {
  return parts.filter(Boolean).join('\n\n');
}

/** The legacy `careers` row the website reads, built from a Recruitment job. */
export function toWebsiteCareer(job: JobOpening) {
  const arrangement = job.work_arrangement ? WORK_ARRANGEMENT[job.work_arrangement] : '';
  const location = [job.location?.trim(), arrangement].filter(Boolean).join(' · ');
  return {
    id: job.id,
    title: job.title.trim(),
    type: job.type || 'Full-time',
    location,
    description: joinSections(
      job.description.trim(),
      section('Responsibilities', job.responsibilities),
      section('Benefits', job.benefits),
    ),
    requirements: joinSections(
      (job.qualifications ?? job.requirements ?? '').trim(),
      job.skills.length ? `Required skills\n${job.skills.join(', ')}` : '',
    ),
    application_link: job.application_link ?? '',
    is_active: job.is_active,
  };
}

/**
 * Copy the job to the public careers table. Returns null when done (or not
 * needed in this build), otherwise a message for the user: the job itself is
 * already saved in the CRM by then.
 */
export async function syncJobToWebsite(job: JobOpening): Promise<string | null> {
  const transport = defaultHrTransport();
  if (transport === 'function' || transport === 'memory') return null;
  try {
    await cmsService.saveCareer(toWebsiteCareer(job));
    return null;
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return `Saved in the CRM, but the careers page could not be updated: ${reason}`;
  }
}
