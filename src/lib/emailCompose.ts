/**
 * Link that opens a new Gmail message to `to`. Use it instead of `mailto:`,
 * which only opens a blank browser window when no mail app is set up.
 */
export function gmailComposeUrl(to: string, subject?: string | null): string {
  const params = new URLSearchParams({ view: 'cm', fs: '1', to: to.trim() });
  if (subject?.trim()) params.set('su', subject.trim());
  return `https://mail.google.com/mail/?${params.toString()}`;
}
