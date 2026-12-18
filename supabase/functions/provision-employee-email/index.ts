import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { createMailer } from '../_shared/hrms/mailer.ts';
import { buildWelcomeEmail, type WelcomeEmailParams } from '../_shared/welcomeEmail.ts';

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

async function sendWelcomeEmail(
  params: WelcomeEmailParams,
): Promise<{ status: 'sent' | 'failed' | 'not_sent'; error?: string }> {
  const awsKey = Deno.env.get('AWS_ACCESS_KEY_ID')?.trim();
  const awsSecret = Deno.env.get('AWS_SECRET_ACCESS_KEY')?.trim();
  const sesRegion = (Deno.env.get('SES_REGION') || Deno.env.get('AWS_REGION'))?.trim();
  const mailer = createMailer({
    resendApiKey: Deno.env.get('RESEND_API_KEY')?.trim() || null,
    ses: awsKey && awsSecret && sesRegion
      ? {
          accessKeyId: awsKey,
          secretAccessKey: awsSecret,
          region: sesRegion,
          configurationSet: Deno.env.get('SES_CONFIGURATION_SET') || null,
        }
      : null,
    webhookUrl: Deno.env.get('EMAIL_WEBHOOK_URL')?.trim() || null,
    from:
      Deno.env.get('WELCOME_EMAIL_FROM')?.trim() ||
      Deno.env.get('SES_FROM_EMAIL')?.trim() ||
      'Digo Solution Admin <onboarding@digosolution.com>',
  });
  const out = await mailer.send(buildWelcomeEmail(params));
  if (out.status === 'sent') return { status: 'sent' };
  if (out.status === 'not_configured') {
    return {
      status: 'not_sent',
      error: 'RESEND_API_KEY, Amazon SES (AWS keys + SES_FROM_EMAIL) or EMAIL_WEBHOOK_URL is not configured in Edge Function secrets.',
    };
  }
  return { status: 'failed', error: out.error };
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
