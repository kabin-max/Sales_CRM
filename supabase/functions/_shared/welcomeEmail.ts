/**
 * The welcome email an employee gets at their personal address when an admin
 * provisions their company account. Shared by the provision-employee-email
 * Edge Function and the dev server, so both send the same message.
 */

export interface WelcomeEmailParams {
  personalEmail: string;
  fullName: string;
  companyEmail: string;
  password: string;
  departmentName: string;
  loginUrl: string;
}

export interface WelcomeEmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildWelcomeEmail(params: WelcomeEmailParams): WelcomeEmailMessage {
  const subject = `Welcome to Digo Solution — Your Company Email (${params.companyEmail})`;
  const text = [
    `Hi ${params.fullName},`,
    '',
    'Welcome to Digo Solution! Your company email account has been created.',
    '',
    `Department: ${params.departmentName}`,
    `Company Email: ${params.companyEmail}`,
    `Temporary Password: ${params.password}`,
    `Portal URL: ${params.loginUrl}`,
    '',
    'Please sign in and update your password as soon as possible.',
    '',
    'Best regards,',
    'Digo Solution IT & Admin Team',
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; color: #0f172a;">
      <h2 style="margin: 0 0 12px; font-size: 20px;">Welcome to Digo Solution</h2>
      <p style="margin: 0 0 16px; font-size: 14px; line-height: 1.5; color: #334155;">
        Hi ${escapeHtml(params.fullName)}, your company email account has been provisioned by the Admin team.
      </p>
      <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 16px; margin-bottom: 18px;">
        <p style="margin: 0 0 8px; font-size: 13px;"><strong>Department:</strong> ${escapeHtml(params.departmentName)}</p>
        <p style="margin: 0 0 8px; font-size: 13px;"><strong>Company Email:</strong> ${escapeHtml(params.companyEmail)}</p>
        <p style="margin: 0; font-size: 13px;"><strong>Temporary Password:</strong> <code style="background: #e2e8f0; padding: 2px 6px; border-radius: 4px;">${escapeHtml(params.password)}</code></p>
      </div>
      <p style="margin: 0 0 18px; font-size: 13px; color: #475569;">
        Sign in at <a href="${escapeHtml(params.loginUrl)}" style="color: #2563eb;">${escapeHtml(params.loginUrl)}</a> and change your password after first login.
      </p>
      <p style="margin: 0; font-size: 12px; color: #64748b;">Digo Solution IT &amp; Admin Team</p>
    </div>
  `;

  return { to: params.personalEmail, subject, text, html };
}
