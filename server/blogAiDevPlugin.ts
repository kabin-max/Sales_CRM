/**
 * Dev-only Vite middleware for Blog Automation: POST /__blog_ai
 *
 * Mirrors the `blog-ai` Edge Function — the same service from
 * supabase/functions/_shared/marketing/blogAi.ts — with identity from the dev
 * server's resolveActor (Google token or dev quick-login token). AI credentials
 * come from Sales_CRM/.env (server-only names, never VITE_*).
 * Never registered for `vite preview` or production builds.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Connect, Plugin } from 'vite';
import { BlogAiError, BlogAiService, type BlogAiConfig } from '../supabase/functions/_shared/marketing/blogAi.ts';
import type { BridgeActorContext } from './cmsBridge';

export interface BlogAiDevPluginConfig {
  devPort: number;
  resolveActor: (authHeader: string, devTokenHeader: string) => Promise<BridgeActorContext>;
  rejectCrossOrigin: (req: IncomingMessage, res: ServerResponse, devPort: number) => boolean;
  readJsonBody: (req: IncomingMessage) => Promise<Record<string, unknown>>;
  sendJson: (res: ServerResponse, status: number, data: unknown) => void;
  ai: BlogAiConfig;
  /** Tests: inject a service with a fake model. */
  service?: BlogAiService;
}

function statusFor(message: string): number {
  if (message.startsWith('UNAUTHORIZED') || message.startsWith('DOMAIN_NOT_ALLOWED')) return 401;
  if (message.startsWith('FORBIDDEN') || message.startsWith('ACCOUNT_DEACTIVATED') || message.startsWith('EMPLOYEE_NOT_REGISTERED')) return 403;
  return 500;
}

export function blogAiDevPlugin(config: BlogAiDevPluginConfig): Plugin {
  const service = config.service ?? new BlogAiService({ config: config.ai });
  const register = (middlewares: Connect.Server) => {
    middlewares.use('/__blog_ai', async (req, res) => {
      if (req.method !== 'POST') {
        config.sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      if (config.rejectCrossOrigin(req, res, config.devPort)) return;
      try {
        const actor = await config.resolveActor(String(req.headers.authorization ?? ''), String(req.headers['x-digo-dev-token'] ?? ''));
        const body = await config.readJsonBody(req);
        const data = await service.run({ id: actor.id, departmentCode: actor.departmentCode, orgRole: actor.orgRole }, body);
        config.sendJson(res, 200, { data });
      } catch (err) {
        if (err instanceof BlogAiError) {
          config.sendJson(res, err.status, { error: err.message, code: err.code });
          return;
        }
        const message = err instanceof Error ? err.message : 'Request failed';
        config.sendJson(res, statusFor(message), { error: message });
      }
    });
  };
  return {
    name: 'digo-blog-ai',
    configureServer(server) {
      register(server.middlewares);
    },
  };
}
