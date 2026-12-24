/**
 * Dev-only Vite middleware for Google index status: POST /__search_console
 *
 * Mirrors the `search-console` Edge Function (same service), with identity from
 * the dev server's resolveActor. The service account key comes from
 * Sales_CRM/.env (GSC_*, never VITE_*). Not registered for preview or builds.
 */
import type { Plugin } from 'vite';
import { SearchConsoleError, SearchConsoleService, type SearchConsoleConfig } from '../supabase/functions/_shared/marketing/searchConsole.ts';
import type { BlogAiDevPluginConfig } from './blogAiDevPlugin';

type Config = Omit<BlogAiDevPluginConfig, 'ai' | 'service'> & { searchConsole: SearchConsoleConfig };

export function searchConsoleDevPlugin(config: Config): Plugin {
  const service = new SearchConsoleService({ config: config.searchConsole });
  return {
    name: 'digo-search-console',
    configureServer(server) {
      server.middlewares.use('/__search_console', async (req, res) => {
        if (req.method !== 'POST') {
          config.sendJson(res, 405, { error: 'Method not allowed' });
          return;
        }
        if (config.rejectCrossOrigin(req, res, config.devPort)) return;
        try {
          const actor = await config.resolveActor(String(req.headers.authorization ?? ''), String(req.headers['x-digo-dev-token'] ?? ''));
          config.sendJson(res, 200, { data: await service.run(actor, await config.readJsonBody(req)) });
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Request failed';
          const status = err instanceof SearchConsoleError ? err.status : /^(UNAUTHORIZED|DOMAIN_NOT_ALLOWED)/.test(message) ? 401 : /^(FORBIDDEN|ACCOUNT_DEACTIVATED|EMPLOYEE_NOT_REGISTERED)/.test(message) ? 403 : 500;
          config.sendJson(res, status, { error: message });
        }
      });
    },
  };
}
