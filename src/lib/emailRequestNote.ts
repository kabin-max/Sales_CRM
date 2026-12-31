/** The sentence the HRMS puts in front of every onboarding request (see completeOnboarding). */
const ONBOARDING_REFERENCE = /^New hire from onboarding \S+ \([^)]*\); joining [^.\s]+\.\s*/;

/** A request's note for the Admin, without the generated onboarding reference. Empty when nothing else is left. */
export function emailRequestNote(notes: string | null | undefined): string {
  return (notes ?? '').replace(ONBOARDING_REFERENCE, '').trim();
}
