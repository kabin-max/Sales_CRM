import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

interface ProvisionPayload {
  requestId?: string;
  companyEmail: string;
  password: string;
  fullName: string;
  personalEmail?: string;
  departmentCode: string;
  orgRole?: 'admin' | 'team_lead' | 'employee';
  jobTitle?: string;
  phone?: string;
}

const VALID_DEPARTMENTS = new Set(['admin', 'marketing', 'hr', 'sales', 'finance', 'support']);
const VALID_ORG_ROLES = new Set(['admin', 'team_lead', 'employee']);

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

async function sendWelcomeEmail(params: {
  personalEmail: string;
  fullName: string;
  companyEmail: string;
  password: string;
  departmentName: string;
  loginUrl: string;
}): Promise<{ status: 'sent' | 'failed' | 'not_sent'; error?: string }> {
  const resendKey = Deno.env.get('RESEND_API_KEY')?.trim();
  const fromEmail = Deno.env.get('WELCOME_EMAIL_FROM')?.trim() || 'Digo Solution Admin <onboarding@digosolution.com>';

  const subject = `Welcome to Digo Solution — Your Company Email (${params.companyEmail})`;
  const textBody = [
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

  const htmlBody = `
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

  if (resendKey) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: [params.personalEmail],
          subject,
          text: textBody,
          html: htmlBody,
        }),
      });
      if (!res.ok) {
        const errText = await res.text();
        return { status: 'failed', error: `Resend HTTP ${res.status}: ${errText}` };
      }
      return { status: 'sent' };
    } catch (err) {
      return { status: 'failed', error: err instanceof Error ? err.message : 'Email delivery error' };
    }
  }

  const webhookUrl = Deno.env.get('EMAIL_WEBHOOK_URL')?.trim();
  if (webhookUrl) {
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: params.personalEmail,
          subject,
          text: textBody,
          html: htmlBody,
        }),
      });
      if (!res.ok) {
        const errText = await res.text();
        return { status: 'failed', error: `Webhook HTTP ${res.status}: ${errText}` };
      }
      return { status: 'sent' };
    } catch (err) {
      return { status: 'failed', error: err instanceof Error ? err.message : 'Webhook delivery error' };
    }
  }

  return {
    status: 'not_sent',
    error: 'RESEND_API_KEY or EMAIL_WEBHOOK_URL is not configured in Edge Function secrets.',
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return jsonResponse({ error: 'Method not allowed' }, 405);
  }

  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return jsonResponse({ error: 'Supabase environment variables are missing.' }, 500);
  }

  const authHeader = req.headers.get('Authorization') ?? '';
  if (!authHeader.startsWith('Bearer ')) {
    return jsonResponse({ error: 'Missing Authorization bearer token.' }, 401);
  }

  // Verify caller identity & admin status
  const callerClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: authHeader } },
  });
  const { data: userData, error: userErr } = await callerClient.auth.getUser();
  if (userErr || !userData?.user) {
    return jsonResponse({ error: 'Unauthorized caller.' }, 401);
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: callerProfile, error: profErr } = await adminClient
    .from('profiles')
    .select('id, role, department_code, org_role, status')
    .eq('id', userData.user.id)
    .single();

  const callerIsAdmin = Boolean(
    callerProfile &&
      callerProfile.status === 'active' &&
      (callerProfile.role === 'admin' ||
        callerProfile.department_code === 'admin' ||
        callerProfile.org_role === 'admin')
  );

  if (profErr || !callerIsAdmin) {
    return jsonResponse({ error: 'Forbidden: Only active Admins can provision employee emails.' }, 403);
  }

  let payload: ProvisionPayload;
  try {
    payload = (await req.json()) as ProvisionPayload;
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body.' }, 400);
  }

  const companyEmail = (payload.companyEmail ?? '').trim().toLowerCase();
  const personalEmail = (payload.personalEmail ?? '').trim().toLowerCase();
  const fullName = (payload.fullName ?? '').trim();
  const password = payload.password ?? '';
  const departmentCode = (payload.departmentCode ?? '').trim().toLowerCase();
  const rawOrgRole = (payload.orgRole ?? 'employee').trim().toLowerCase();
  const resolvedOrgRole: 'admin' | 'team_lead' | 'employee' =
    departmentCode === 'admin' || rawOrgRole === 'admin'
      ? 'admin'
      : VALID_ORG_ROLES.has(rawOrgRole)
        ? (rawOrgRole as 'admin' | 'team_lead' | 'employee')
        : 'employee';
  const effectiveDepartmentCode = resolvedOrgRole === 'admin' ? 'admin' : departmentCode;

  if (!fullName) {
    return jsonResponse({ error: 'Employee fullName is required.' }, 400);
  }
  if (payload.requestId && (!personalEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(personalEmail))) {
    return jsonResponse({ error: 'A valid personalEmail is required.' }, 400);
  }
  if (personalEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(personalEmail)) {
    return jsonResponse({ error: 'Invalid personalEmail format.' }, 400);
  }
  if (!companyEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(companyEmail)) {
    return jsonResponse({ error: 'A valid companyEmail is required.' }, 400);
  }
  if (password.length < 10) {
    return jsonResponse({ error: 'Temporary password must be at least 10 characters.' }, 400);
  }
  if (!VALID_DEPARTMENTS.has(effectiveDepartmentCode)) {
    return jsonResponse({ error: `Invalid departmentCode: ${effectiveDepartmentCode}` }, 400);
  }

  // Validate company email domain against crm_settings
  const { data: domainOk, error: domainErr } = await adminClient.rpc('is_allowed_company_email', {
    p_email: companyEmail,
  });
  if (domainErr || !domainOk) {
    return jsonResponse(
      { error: `Company email ${companyEmail} does not match the allowed company domain.` },
      400
    );
  }

  // Resolve department id & name
  const { data: deptRow, error: deptErr } = await adminClient
    .from('departments')
    .select('id, code, name')
    .eq('code', effectiveDepartmentCode)
    .single();

  if (deptErr || !deptRow) {
    return jsonResponse({ error: `Department ${effectiveDepartmentCode} not found.` }, 400);
  }

  // Create Auth user (triggers handle_new_auth_user -> creates profile)
  const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
    email: companyEmail,
    password,
    email_confirm: true,
    user_metadata: {
      full_name: fullName,
      department_code: effectiveDepartmentCode,
      org_role: resolvedOrgRole,
      job_title: payload.jobTitle?.trim() || null,
      phone: payload.phone?.trim() || null,
      provisioned_by_admin: true,
    },
  });

  if (createErr || !created?.user) {
    return jsonResponse(
      { error: createErr?.message || 'Failed to create auth user.' },
      400
    );
  }

  const createdUserId = created.user.id;
  await adminClient
    .from('profiles')
    .update({
      department_id: deptRow.id,
      department_code: deptRow.code,
      role: deptRow.code,
      org_role: resolvedOrgRole,
    })
    .eq('id', createdUserId);
  const loginUrl = Deno.env.get('APP_LOGIN_URL')?.trim() || 'https://crm.digosolution.com';

  // Send welcome email to personal email if provided
  const emailResult = personalEmail
    ? await sendWelcomeEmail({
        personalEmail,
        fullName,
        companyEmail,
        password,
        departmentName: deptRow.name,
        loginUrl,
      })
    : { status: 'not_sent' as const };

  const nowIso = new Date().toISOString();

  // Update email_provisioning_requests if requestId was supplied
  if (payload.requestId) {
    await adminClient
      .from('email_provisioning_requests')
      .update({
        department_id: deptRow.id,
        department_code: deptRow.code,
        status: 'provisioned',
        provisioned_email: companyEmail,
        provisioned_user_id: createdUserId,
        provisioned_by: callerProfile.id,
        provisioned_at: nowIso,
        welcome_email_status: emailResult.status,
        welcome_email_error: emailResult.error ?? null,
      })
      .eq('id', payload.requestId);
  }

  return jsonResponse({
    userId: createdUserId,
    companyEmail,
    personalEmail,
    departmentCode: deptRow.code,
    welcomeEmailStatus: emailResult.status,
    welcomeEmailError: emailResult.error ?? null,
  });
});
