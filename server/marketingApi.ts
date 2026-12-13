/**
 * Digital Marketing API (dev/preview server middleware): POST /__dm_api
 *
 * Authoritative backend for the Digital Marketing workspace when the CRM runs
 * without the Supabase backend (VITE_USE_SUPABASE_BACKEND=false), mirroring the
 * existing /__digo_cms_bridge conventions:
 *   - identity comes ONLY from a verified Google token or dev-session token
 *     (resolveActor from server/cmsBridge.ts) — client-sent role headers are ignored;
 *   - every command is validated and permission-checked by the shared domain
 *     module (src/lib/marketing/dmDomain.ts) against the server-resolved actor;
 *   - reads are filtered to the records the actor may see;
 *   - writes are serialized and persisted atomically (temp file + rename) to
 *     .local-dm-db.json, separate from the CRM state file.
 */
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Connect, Plugin } from 'vite';
import { DEV_TOKEN_RENEWED_HEADER, renewDevSessionTokenIfStale, resolveActor, type DevDbRecord } from './cmsBridge';
import {
  DmError,
  applyDmChanges,
  executeDmCommand,
  getDmCapabilities,
  normalizeDmState,
  selectVisibleState,
  toDmMember,
  type DmCommand,
} from '../src/lib/marketing/dmDomain';
import type { DmActor, DmMember, DmState } from '../src/types/marketing';

export interface MarketingApiConfig {
  dbPath: string;
  allowedDomains: string[];
  devQuickLoginEnabled: boolean;
  googleClientId: string;
  readDevDb: () => DevDbRecord;
  readJsonBody: (req: IncomingMessage) => Promise<Record<string, unknown>>;
  sendJson: (res: ServerResponse, statusCode: number, data: unknown) => void;
  rejectCrossOrigin: (req: IncomingMessage, res: ServerResponse) => boolean;
}

export function readDmDb(dbPath: string): DmState {
  if (!fs.existsSync(dbPath)) return normalizeDmState(null);
  try {
    return normalizeDmState(JSON.parse(fs.readFileSync(dbPath, 'utf8')) as Partial<DmState>);
  } catch {
    throw new Error('DM_DB_CORRUPT: Could not read the Digital Marketing data file.');
  }
}

export function writeDmDb(dbPath: string, state: DmState): void {
  const tmp = `${dbPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
  fs.renameSync(tmp, dbPath);
}

export function directoryFromDevDb(db: DevDbRecord): DmMember[] {
  return (db.profiles ?? [])
    .map((p) => toDmMember(p as Record<string, unknown>))
    .filter((m): m is DmMember => Boolean(m))
    .sort((a, b) => a.full_name.localeCompare(b.full_name));
}

function statusForError(message: string): number {
  if (message.startsWith('UNAUTHORIZED') || message.startsWith('DOMAIN_NOT_ALLOWED')) return 401;
  if (
    message.startsWith('FORBIDDEN') ||
    message.startsWith('ACCOUNT_DEACTIVATED') ||
    message.startsWith('EMPLOYEE_NOT_REGISTERED')
  ) {
    return 403;
  }
  if (message.startsWith('NOT_FOUND')) return 404;
  if (message.startsWith('CONFLICT')) return 409;
  if (message.startsWith('VALIDATION')) return 400;
  return 500;
}

export function marketingApiPlugin(config: MarketingApiConfig): Plugin {
  // Serialize all writes: each command reads, validates and writes as one unit.
  let queue: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(fn: () => T | Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn);
    queue = run.catch(() => undefined);
    return run;
  };

  const register = (middlewares: Connect.Server) => {
    middlewares.use('/__dm_api', async (req, res) => {
      if (req.method !== 'POST') {
        config.sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      if (config.rejectCrossOrigin(req, res)) return;

      try {
        const bridgeActor = await resolveActor(
          String(req.headers.authorization ?? ''),
          String(req.headers['x-digo-dev-token'] ?? ''),
          config.allowedDomains,
          config.devQuickLoginEnabled,
          config.googleClientId,
          config.readDevDb,
        );
        const renewedDevToken = renewDevSessionTokenIfStale(String(req.headers['x-digo-dev-token'] ?? ''));
        if (renewedDevToken && !String(req.headers.authorization ?? '').startsWith('Bearer ')) {
          res.setHeader(DEV_TOKEN_RENEWED_HEADER, renewedDevToken);
        }
        const actor: DmActor = {
          id: bridgeActor.id,
          email: bridgeActor.email,
          fullName: bridgeActor.fullName,
          departmentCode: bridgeActor.departmentCode,
          orgRole: bridgeActor.orgRole,
        };
        const body = await config.readJsonBody(req);
        const action = String(body.action ?? '');
        const members = directoryFromDevDb(config.readDevDb());

        if (action === 'snapshot') {
          const state = readDmDb(config.dbPath);
          config.sendJson(res, 200, {
            data: {
              ...selectVisibleState(state, actor),
              members,
              capabilities: getDmCapabilities(actor),
            },
          });
          return;
        }

        if (action === 'execute') {
          const command = body.command as DmCommand | undefined;
          if (!command || typeof command !== 'object' || typeof command.type !== 'string') {
            config.sendJson(res, 400, { error: 'VALIDATION: command is required.' });
            return;
          }
          const record = await exclusive(() => {
            const state = readDmDb(config.dbPath);
            const result = executeDmCommand(state, actor, members, command, {
              now: new Date().toISOString(),
              newId: () => crypto.randomUUID(),
            });
            writeDmDb(config.dbPath, applyDmChanges(state, result.changes));
            return result.record;
          });
          config.sendJson(res, 200, { data: record });
          return;
        }

        config.sendJson(res, 400, { error: `Unknown action "${action}".` });
      } catch (err) {
        const message = err instanceof DmError || err instanceof Error ? err.message : 'Request failed';
        config.sendJson(res, statusForError(message), { error: message });
      }
    });
  };

  return {
    name: 'digo-marketing-api',
    configureServer(server) {
      register(server.middlewares);
    },
  };
}

export const DM_DB_FILENAME = '.local-dm-db.json';
export const resolveDmDbPath = (rootDir: string): string => path.resolve(rootDir, DM_DB_FILENAME);
