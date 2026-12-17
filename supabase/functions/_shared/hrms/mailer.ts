/**
 * HRMS — outbound email.
 *
 * Supports:
 *   1. Resend (RESEND_API_KEY)
 *   2. Amazon SES v2 (AWS_ACCESS_KEY_ID + AWS_SECRET_ACCESS_KEY + AWS_REGION + SES_FROM_EMAIL)
 *   3. Webhook (EMAIL_WEBHOOK_URL)
 *
 * With none configured, messages are still recorded with status
 * `not_configured`, so HR can see nothing went out.
 */
import { signedAwsFetch, type FetchLike } from './awsSigV4.ts';
import { toBase64 } from './format.ts';
import type { Mailer, MailMessage, MailResult } from './repo.ts';

export interface SesConfig {
  accessKeyId: string;
  secretAccessKey: string;
  region: string;
  configurationSet?: string | null;
}

export interface MailerConfig {
  resendApiKey?: string | null;
  ses?: SesConfig | null;
  webhookUrl?: string | null;
  from: string;
  replyTo?: string | null;
  fetch?: FetchLike;
  now?: () => Date;
}

const enc = new TextEncoder();

function wrap76(b64: string): string {
  const lines: string[] = [];
  for (let i = 0; i < b64.length; i += 76) lines.push(b64.slice(i, i + 76));
  return lines.join('\r\n');
}

function cleanHeader(v: string): string {
  return v.replace(/[\r\n]+/g, ' ').trim();
}

function encodeSubject(subject: string): string {
  const s = cleanHeader(subject);
  return /^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${toBase64(enc.encode(s))}?=`;
}

/** Builds an RFC 2822 MIME message (with optional PDF attachments) for Amazon SES Raw email. */
export function buildMimeMessage(params: {
  from: string;
  to: string;
  replyTo?: string | null;
  subject: string;
  text: string;
  html: string;
  attachments?: Array<{ filename: string; content: Uint8Array }>;
}): string {
  const altBoundary = `----digo-alt-${globalThis.crypto.randomUUID()}`;
  const headers = [
    `From: ${cleanHeader(params.from)}`,
    `To: ${cleanHeader(params.to)}`,
    ...(params.replyTo ? [`Reply-To: ${cleanHeader(params.replyTo)}`] : []),
    `Subject: ${encodeSubject(params.subject)}`,
    'MIME-Version: 1.0',
  ];

  const altPart = [
    `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
    '',
    `--${altBoundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap76(toBase64(enc.encode(params.text))),
    `--${altBoundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    wrap76(toBase64(enc.encode(params.html))),
    `--${altBoundary}--`,
  ].join('\r\n');

  if (!params.attachments?.length) {
    return `${headers.join('\r\n')}\r\n${altPart}`;
  }

  const mixBoundary = `----digo-mix-${globalThis.crypto.randomUUID()}`;
  const parts = [
    ...headers,
    `Content-Type: multipart/mixed; boundary="${mixBoundary}"`,
    '',
    `--${mixBoundary}`,
    altPart,
  ];

  for (const att of params.attachments) {
    const fname = cleanHeader(att.filename).replace(/"/g, '_');
    const ctype = fname.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'application/octet-stream';
    parts.push(
      `--${mixBoundary}`,
      `Content-Type: ${ctype}; name="${fname}"`,
      `Content-Disposition: attachment; filename="${fname}"`,
      'Content-Transfer-Encoding: base64',
      '',
      wrap76(toBase64(att.content)),
    );
  }
  parts.push(`--${mixBoundary}--`);
  return parts.join('\r\n');
}

async function sendViaSes(
  ses: SesConfig,
  payloadObj: Record<string, unknown>,
  f: FetchLike,
  now: Date,
): Promise<Response> {
  return signedAwsFetch({
    url: `https://email.${ses.region}.amazonaws.com/v2/email/outbound-emails`,
    method: 'POST',
    service: 'ses',
    region: ses.region,
    credentials: { accessKeyId: ses.accessKeyId, secretAccessKey: ses.secretAccessKey },
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payloadObj),
    now,
    fetch: f,
  });
}

export function createMailer(cfg: MailerConfig): Mailer {
  const f = cfg.fetch ?? fetch;
  const now = cfg.now ?? (() => new Date());
  return {
    async send(msg: MailMessage): Promise<MailResult> {
      if (cfg.resendApiKey) {
        try {
          const res = await f('https://api.resend.com/emails', {
            method: 'POST',
            headers: { Authorization: `Bearer ${cfg.resendApiKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              from: cfg.from,
              to: [msg.to],
              subject: msg.subject,
              text: msg.text,
              html: msg.html,
              ...(cfg.replyTo ? { reply_to: cfg.replyTo } : {}),
              ...(msg.attachments?.length
                ? { attachments: msg.attachments.map((a) => ({ filename: a.filename, content: toBase64(a.content) })) }
                : {}),
            }),
          });
          if (!res.ok) return { status: 'failed', provider: 'resend', error: `Resend HTTP ${res.status}: ${(await res.text()).slice(0, 300)}` };
          return { status: 'sent', provider: 'resend' };
        } catch (err) {
          return { status: 'failed', provider: 'resend', error: err instanceof Error ? err.message : 'Email delivery error' };
        }
      }

      if (cfg.ses?.accessKeyId && cfg.ses?.secretAccessKey && cfg.ses?.region) {
        try {
          const rawMime = buildMimeMessage({
            from: cfg.from,
            to: msg.to,
            replyTo: cfg.replyTo,
            subject: msg.subject,
            text: msg.text,
            html: msg.html,
            attachments: msg.attachments,
          });
          const payload: Record<string, unknown> = {
            FromEmailAddress: cfg.from,
            Destination: { ToAddresses: [msg.to] },
            Content: { Raw: { Data: toBase64(enc.encode(rawMime)) } },
            ...(cfg.replyTo ? { ReplyToAddresses: [cfg.replyTo] } : {}),
            ...(cfg.ses.configurationSet ? { ConfigurationSetName: cfg.ses.configurationSet } : {}),
          };
          const res = await sendViaSes(cfg.ses, payload, f, now());
          if (!res.ok) return { status: 'failed', provider: 'ses', error: `SES HTTP ${res.status}: ${(await res.text()).slice(0, 300)}` };
          return { status: 'sent', provider: 'ses' };
        } catch (err) {
          return { status: 'failed', provider: 'ses', error: err instanceof Error ? err.message : 'SES delivery error' };
        }
      }

      if (cfg.webhookUrl) {
        try {
          const res = await f(cfg.webhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              to: msg.to,
              subject: msg.subject,
              text: msg.text,
              html: msg.html,
              attachments: msg.attachments?.map((a) => ({ filename: a.filename, content: toBase64(a.content) })),
            }),
          });
          if (!res.ok) return { status: 'failed', provider: 'webhook', error: `Webhook HTTP ${res.status}` };
          return { status: 'sent', provider: 'webhook' };
        } catch (err) {
          return { status: 'failed', provider: 'webhook', error: err instanceof Error ? err.message : 'Webhook delivery error' };
        }
      }

      return { status: 'not_configured', provider: null, error: 'RESEND_API_KEY, Amazon SES, or EMAIL_WEBHOOK_URL is not configured.' };
    },
  };
}

/** Tests and local development: keeps every message in memory. */
export class MemoryMailer implements Mailer {
  readonly sent: MailMessage[] = [];
  constructor(private readonly result: MailResult['status'] = 'sent') {}
  async send(msg: MailMessage): Promise<MailResult> {
    this.sent.push(msg);
    return { status: this.result, provider: 'memory' };
  }
}
