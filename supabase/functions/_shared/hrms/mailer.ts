/**
 * HRMS — outbound email, through the provider the shared project already uses
 * (see supabase/functions/provision-employee-email): Resend when
 * RESEND_API_KEY is set, otherwise EMAIL_WEBHOOK_URL. With neither, messages
 * are still recorded, with status `not_configured`, so HR can see nothing went out.
 */
import { toBase64 } from './format.ts';
import type { Mailer, MailMessage, MailResult } from './repo.ts';

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export interface MailerConfig {
  resendApiKey?: string | null;
  webhookUrl?: string | null;
  from: string;
  replyTo?: string | null;
  fetch?: FetchLike;
}

export function createMailer(cfg: MailerConfig): Mailer {
  const f = cfg.fetch ?? fetch;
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
      return { status: 'not_configured', provider: null, error: 'RESEND_API_KEY or EMAIL_WEBHOOK_URL is not configured.' };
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
