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
import {
  PublishError,
  SIGNATURE_HEADER,
  SocialPublishingService,
  type PublishConfig,
} from '../supabase/functions/_shared/marketing/socialPublishing.ts';
import { createPublicUrlMediaResolver, createSupabaseStorageMediaResolver } from '../supabase/functions/_shared/marketing/socialMedia.ts';
import { createStatePublishRepo } from '../supabase/functions/_shared/marketing/socialRepos.ts';
import { AI_CALLBACK_TOKEN_HEADER, SocialAiGenerationService, type AiConfig } from '../supabase/functions/_shared/marketing/socialAi.ts';
import { createStateAiRepo } from '../supabase/functions/_shared/marketing/socialAiRepos.ts';
import type { AiContent } from '../supabase/functions/_shared/marketing/socialAi.ts';
import type { MediaResolver } from '../supabase/functions/_shared/marketing/socialPublishing.ts';

export interface MarketingApiConfig {
  dbPath: string;
  allowedDomains: string[];
  devQuickLoginEnabled: boolean;
  googleClientId: string;
  readDevDb: () => DevDbRecord;
  readJsonBody: (req: IncomingMessage) => Promise<Record<string, unknown>>;
  sendJson: (res: ServerResponse, statusCode: number, data: unknown) => void;
  rejectCrossOrigin: (req: IncomingMessage, res: ServerResponse) => boolean;
  /** Social publishing (n8n) settings — server-only, never sent to the browser. */
  publish?: PublishConfig;
  /** Storage project used to sign poster download URLs (optional). */
  mediaSupabaseUrl?: string;
  mediaServiceRoleKey?: string;
  /** How often the dev server dispatches due scheduled posts. 0 = off. */
  publishSchedulerIntervalMs?: number;
  /** AI content generation (n8n) settings — server-only, never sent to the browser. */
  ai?: AiConfig;
  /** Storage buckets AI generation may send posters from (default: blog-images). */
  aiMediaBuckets?: string[];
}

const CALLBACK_BODY_BYTES = 256 * 1024;

function readRawBody(req: IncomingMessage, maxBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('VALIDATION: Request body is too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

/** Builds the publishing service over the dev JSON store. */
export function createDevPublishingService(config: Pick<MarketingApiConfig, 'dbPath' | 'publish' | 'mediaSupabaseUrl' | 'mediaServiceRoleKey' | 'publishSchedulerIntervalMs'>) {
  const repo = createStatePublishRepo(
    () => readDmDb(config.dbPath),
    (state) => writeDmDb(config.dbPath, normalizeDmState(state)),
  );
  const media =
    config.mediaSupabaseUrl && config.mediaServiceRoleKey
      ? createSupabaseStorageMediaResolver({ supabaseUrl: config.mediaSupabaseUrl, serviceRoleKey: config.mediaServiceRoleKey })
      : createPublicUrlMediaResolver();
  return new SocialPublishingService({
    repo,
    media,
    config: {
      webhookUrl: null,
      webhookSecret: null,
      callbackUrl: null,
      callbackSecret: null,
      ...config.publish,
      schedulerEnabled: (config.publishSchedulerIntervalMs ?? 0) > 0,
    },
    newId: () => crypto.randomUUID(),
  });
}

/** Builds the AI generation service over the dev JSON store. */
export function createDevAiService(config: Pick<MarketingApiConfig, 'dbPath' | 'ai' | 'mediaSupabaseUrl' | 'mediaServiceRoleKey' | 'aiMediaBuckets'>) {
  const repo = createStateAiRepo(
    () => readDmDb(config.dbPath) as unknown as { contents: AiContent[]; ai_generations: never[]; activities: unknown[] },
    (state) => writeDmDb(config.dbPath, normalizeDmState(state as unknown as DmState)),
  );
  const signing = Boolean(config.mediaSupabaseUrl && config.mediaServiceRoleKey);
  // Only this project's Storage, signed for 15 minutes; any other URL is refused.
  const media: MediaResolver = signing
    ? createSupabaseStorageMediaResolver({
        supabaseUrl: config.mediaSupabaseUrl as string,
        serviceRoleKey: config.mediaServiceRoleKey as string,
        expiresInSeconds: 900,
        rejectExternal: true,
        allowedBuckets: config.aiMediaBuckets?.length ? config.aiMediaBuckets : ['blog-images'],
      })
    : {
        async resolve() {
          throw new PublishError(503, 'MEDIA_UNAVAILABLE', 'Poster signing is not configured on the server.');
        },
      };
  return new SocialAiGenerationService({
    repo,
    media,
    config: { webhookUrl: null, webhookToken: null, callbackUrl: null, ...config.ai, mediaSigning: signing },
    newId: () => crypto.randomUUID(),
  });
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
  if (message.startsWith('PUBLISHING_NOT_CONFIGURED')) return 503;
  if (message.startsWith('MEDIA_UNAVAILABLE')) return 400;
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

  const publishing = createDevPublishingService(config);
  const aiGeneration = createDevAiService(config);

  const register = (middlewares: Connect.Server) => {
    // Results from the publishing automation (n8n → CRM). Authenticated only by
    // the HMAC signature, so it takes no browser session and no CORS.
    middlewares.use('/__dm_publish_callback', async (req, res) => {
      if (req.method !== 'POST') {
        config.sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      try {
        const raw = await readRawBody(req, CALLBACK_BODY_BYTES);
        const summary = await publishing.handleCallback(raw, String(req.headers[SIGNATURE_HEADER.toLowerCase()] ?? ''));
        config.sendJson(res, 200, { data: summary });
      } catch (err) {
        const status = err instanceof PublishError ? err.status : 500;
        config.sendJson(res, status, { error: err instanceof Error ? err.message : 'Callback failed' });
      }
    });

    // AI generation results (n8n → CRM). Separate from the publishing callback;
    // authenticated only by the one-time per-request callback token.
    middlewares.use('/__dm_ai_callback', async (req, res) => {
      if (req.method !== 'POST') {
        config.sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }
      try {
        const raw = await readRawBody(req, 64 * 1024);
        const summary = await aiGeneration.handleCallback(raw, String(req.headers[AI_CALLBACK_TOKEN_HEADER.toLowerCase()] ?? ''));
        config.sendJson(res, 200, { data: summary });
      } catch (err) {
        const status = err instanceof PublishError ? err.status : 500;
        config.sendJson(res, status, { error: err instanceof PublishError ? err.message : 'Callback failed' });
      }
    });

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

        if (action.startsWith('ai.')) {
          if (actor.orgRole !== 'admin' && actor.departmentCode !== 'marketing') {
            config.sendJson(res, 403, { error: 'FORBIDDEN: The Digital Marketing workspace is only available to the Marketing department and Admins.' });
            return;
          }
          let data: unknown;
          if (action === 'ai.status') data = aiGeneration.status();
          else if (action === 'ai.generate') {
            data = await aiGeneration.requestGeneration(actor, { content_id: String(body.content_id ?? ''), instruction: body.instruction });
          } else {
            config.sendJson(res, 400, { error: `Unknown action "${action}".` });
            return;
          }
          config.sendJson(res, 200, { data });
          return;
        }

        if (action.startsWith('publish.')) {
          if (actor.orgRole !== 'admin' && actor.departmentCode !== 'marketing') {
            config.sendJson(res, 403, { error: 'FORBIDDEN: The Digital Marketing workspace is only available to the Marketing department and Admins.' });
            return;
          }
          const contentId = String(body.content_id ?? '');
          let data: unknown;
          if (action === 'publish.status') data = publishing.status();
          else if (action === 'publish.request') {
            data = await publishing.requestPublish(actor, {
              content_id: contentId,
              mode: body.mode === 'schedule' ? 'schedule' : 'now',
              scheduled_for: typeof body.scheduled_for === 'string' ? body.scheduled_for : null,
            });
          } else if (action === 'publish.retry') {
            data = await publishing.retry(actor, {
              content_id: contentId,
              target_ids: Array.isArray(body.target_ids) ? body.target_ids.map(String) : undefined,
            });
          } else if (action === 'publish.cancel') data = await publishing.cancelSchedule(actor, { content_id: contentId });
          else {
            config.sendJson(res, 400, { error: `Unknown action "${action}".` });
            return;
          }
          config.sendJson(res, 200, { data });
          return;
        }

        config.sendJson(res, 400, { error: `Unknown action "${action}".` });
      } catch (err) {
        if (err instanceof PublishError) {
          config.sendJson(res, err.status, { error: err.message, code: err.code });
          return;
        }
        const message = err instanceof DmError || err instanceof Error ? err.message : 'Request failed';
        config.sendJson(res, statusForError(message), { error: message });
      }
    });
  };

  return {
    name: 'digo-marketing-api',
    configureServer(server) {
      register(server.middlewares);
      const every = config.publishSchedulerIntervalMs ?? 0;
      if (every > 0) {
        let running = false;
        const timer = setInterval(() => {
          if (running) return;
          running = true;
          Promise.all([publishing.runDue(), aiGeneration.expireStale()])
            .catch((err) => console.warn('[digo] social publishing scheduler:', err instanceof Error ? err.message : err))
            .finally(() => {
              running = false;
            });
        }, every);
        timer.unref?.();
        server.httpServer?.once('close', () => clearInterval(timer));
      }
    },
  };
}

export const DM_DB_FILENAME = '.local-dm-db.json';
export const resolveDmDbPath = (rootDir: string): string => path.resolve(rootDir, DM_DB_FILENAME);
