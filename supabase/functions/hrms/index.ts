/**
 * Supabase Edge Function: hrms (SHARED Digo project — same database as the
 * careers page). Deploy with verify_jwt = false: employees authenticate with a
 * Google access token in `x-google-access-token` (verified inside), the careers
 * page and candidate links use /public/* routes, and the scheduler uses
 * x-cron-secret. All logic lives in ../_shared/hrms (runtime-neutral, unit-tested).
 *
 * Secrets: HRMS_ENABLED, GOOGLE_CLIENT_ID, ALLOWED_EMAIL_DOMAINS,
 * CORS_ALLOWED_ORIGINS (CRM), PUBLIC_CORS_ORIGINS (website), HRMS_CRON_SECRET,
 * Amazon SES (AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, AWS_REGION,
 * SES_FROM_EMAIL, SES_CONFIGURATION_SET) or RESEND_API_KEY / EMAIL_WEBHOOK_URL,
 * HR_EMAIL_FROM.
 * Injected by Supabase: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_DB_URL.
 */
import { createAwsAtsProvider } from '../_shared/hrms/cvScreening.ts';
import { createHrmsHandler, readHrmsEnv } from '../_shared/hrms/handler.ts';
import { createMailer } from '../_shared/hrms/mailer.ts';
import { PostgresHrRepo } from './postgresRepo.ts';
import { createSupabaseFileStore } from './storage.ts';

const get = (k: string) => Deno.env.get(k);
const env = readHrmsEnv(get);
const dbUrl = get('SUPABASE_DB_URL');
const supabaseUrl = get('SUPABASE_URL');
const serviceKey = get('SUPABASE_SERVICE_ROLE_KEY');
if (!dbUrl || !supabaseUrl || !serviceKey) throw new Error('SUPABASE_DB_URL, SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');

let repo: PostgresHrRepo | null = null;
const files = createSupabaseFileStore(supabaseUrl, serviceKey);
const awsKey = get('AWS_ACCESS_KEY_ID');
const awsSecret = get('AWS_SECRET_ACCESS_KEY');
const awsRegion = get('AWS_REGION');
const mailer = createMailer({
  resendApiKey: get('RESEND_API_KEY') || null,
  ses: awsKey && awsSecret && awsRegion
    ? { accessKeyId: awsKey, secretAccessKey: awsSecret, region: awsRegion, configurationSet: get('SES_CONFIGURATION_SET') || null }
    : null,
  webhookUrl: get('EMAIL_WEBHOOK_URL') || null,
  from: get('HR_EMAIL_FROM') || get('SES_FROM_EMAIL') || 'Digo Solution Careers <careers@digosolution.com>',
  replyTo: get('HR_EMAIL_REPLY_TO') || null,
});
const ats = createAwsAtsProvider(
  awsKey && awsSecret && awsRegion
    ? {
        accessKeyId: awsKey,
        secretAccessKey: awsSecret,
        region: awsRegion,
        bedrockRegion: get('BEDROCK_REGION') || awsRegion,
        bedrockModelId: get('BEDROCK_NOVA_LITE_MODEL_ID') || 'amazon.nova-lite-v1:0',
        textractBucket: get('TEXTRACT_S3_BUCKET') || null,
        textractPrefix: get('TEXTRACT_S3_PREFIX') || null,
      }
    : null,
);

Deno.serve(
  createHrmsHandler(env, {
    repo: () => (repo ??= PostgresHrRepo.connect(dbUrl)),
    files: () => files,
    mailer: () => mailer,
    ats: () => ats,
  }),
);
