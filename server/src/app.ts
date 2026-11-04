// The HTTP API. Kept apart from index.ts so the tests can call the routes
// directly, without opening a port.
//
//   GET    /api/health          { ok: true }
//   POST   /api/owners          register a new backup key: { loginToken, wrappedDataKey } → 201 {}
//   GET    /api/owners/me       the key's usage and data key:
//                                 { createdAt, usedBytes, quotaBytes, campaignCount, wrappedDataKey }
//   DELETE /api/owners/me       delete all of the key's backups, and the key
//   GET    /api/campaigns       summaries of the key's stored campaigns
//   GET    /api/campaigns/:id   the campaign's backup zip
//   PUT    /api/campaigns/:id   store an encrypted backup zip (replaces what was stored)
//   DELETE /api/campaigns/:id   delete the stored copy
//
// The app makes backup keys itself and never sends them (see loginToken.ts).
// The /me and campaign routes need "Authorization: Bearer <login token>", and
// only ever see that key's campaigns: another key's campaign is "not found".
// Errors are JSON: { "error": "<message for the user>" }.

import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import type pg from 'pg';
import {
  backupFromZip,
  backupToZip,
  BackupFormatError,
  BackupTooLargeError,
  checkEncrypted,
  isCiphertext,
  isUuid,
  storedBytes,
} from './backupFormat.js';
import {
  createOwner,
  deleteCampaign,
  deleteOwner,
  findOwner,
  getCampaignBackup,
  getCampaignSummary,
  getOwnerUsage,
  listCampaigns,
  QuotaExceededError,
  RecordsTakenError,
  saveCampaignBackup,
  ServerFullError,
  type StorageLimits,
  TokenTakenError,
} from './db.js';
import type { ImageStore } from './imageStore.js';
import { isLoginToken } from './loginToken.js';

/** Largest backup the server accepts. Map images make up most of a backup. */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/** Largest request to register a key. Its token and data key take a few hundred bytes. */
const MAX_NEW_KEY_BYTES = 4 * 1024;

const MB = 1024 * 1024;

/** Limits that keep one person (or a script) from filling the free database. */
export interface Limits extends StorageLimits {
  /** Most backup keys the server makes in any hour, for everyone together. */
  keysPerHour: number;
  /** Most uploads and restores running at once, for everyone together. */
  transfersAtOnce: number;
}

export const DEFAULT_LIMITS: Limits = {
  ownerQuotaBytes: 100 * MB,
  // Under the 0.5 GB that Neon's free plan allows, leaving room for indexes.
  totalQuotaBytes: 400 * MB,
  keysPerHour: 60,
  // The largest upload peaks at about 485 MB of the 512 MB on Render's free plan, so one at a time. The
  // rest are told to try again, rather than waiting with their bodies in memory.
  transfersAtOnce: 1,
};

const HOUR_MS = 60 * 60 * 1000;

export interface AppOptions {
  pool: pg.Pool;
  /** Where map images are kept (R2). Without one, they are kept in Postgres. */
  imageStore?: ImageStore;
  /** Origins the app is served from, e.g. "https://ac-notes.vercel.app". Browsers block the rest. */
  clientOrigins: string[];
  /** Defaults to DEFAULT_LIMITS. */
  limits?: Partial<Limits>;
  /** The time in milliseconds, for the key rate limit. Tests pass a fake clock. */
  now?: () => number;
}

/** What the routes behind requireBackupKey can read from the context. */
interface Env {
  Variables: { ownerId: string };
}

function errorResponse(c: Context, status: 400 | 401 | 404 | 409 | 413 | 429 | 500 | 507, error: string) {
  return c.json({ error }, status);
}

const UNKNOWN_KEY = 'This backup key isn’t recognized. Check it and try again.';
const NO_BACKUP = 'There is no online backup of this campaign.';
const ANOTHER_REQUEST = 'This backup key is still busy with another request. Wait for it to finish, then try again.';
const SERVER_BUSY = 'The backup server is busy with someone else’s backup. Try again in a minute.';
const BAD_NEW_KEY = 'The backup server couldn’t read the new backup key. Reload the app, then try again.';

/**
 * Allows at most `limit` events in any `windowMs`, counted for the whole
 * server. Not per IP address: behind Render's proxy, the address a request
 * says it comes from can be faked. Kept in memory, so it starts over when the
 * server restarts, which is fine for a limit this coarse.
 */
function slidingWindow(limit: number, windowMs: number, now: () => number): () => boolean {
  let times: number[] = [];
  return function tryTake() {
    const time = now();
    times = times.filter((earlier) => earlier > time - windowMs);
    if (times.length >= limit) return false;
    times.push(time);
    return true;
  };
}

export function createApp({
  pool,
  imageStore,
  clientOrigins,
  limits: limitOptions,
  now = Date.now,
}: AppOptions): Hono<Env> {
  const limits: Limits = { ...DEFAULT_LIMITS, ...limitOptions };
  const tryMakeKey = slidingWindow(limits.keysPerHour, HOUR_MS, now);
  const app = new Hono<Env>();

  // First, so the browser's preflight requests are answered before the key is checked.
  app.use(
    '/api/*',
    cors({
      origin: clientOrigins,
      allowMethods: ['GET', 'POST', 'PUT', 'DELETE'],
      allowHeaders: ['Authorization', 'Content-Type'],
      maxAge: 600,
    }),
  );

  /** Finds the owner of the request's login token, or answers 401. */
  const requireBackupKey = createMiddleware<Env>(async (c, next) => {
    const match = /^Bearer (.+)$/i.exec(c.req.header('Authorization') ?? '');
    const token = match?.[1];
    const ownerId = isLoginToken(token) ? await findOwner(pool, token) : undefined;
    if (ownerId === undefined) return errorResponse(c, 401, UNKNOWN_KEY);
    c.set('ownerId', ownerId);
    await next();
  });
  app.use('/api/owners/me', requireBackupKey);
  app.use('/api/campaigns', requireBackupKey);
  app.use('/api/campaigns/*', requireBackupKey);

  // Kept in memory: there is one server, and a restart ends what it counts.
  const busyOwners = new Set<string>();
  let transfers = 0;

  /**
   * One change at a time per key. Each waits for the owner's lock while holding
   * a database connection, so without this one key could use up all of them.
   */
  const oneAtATime = createMiddleware<Env>(async (c, next) => {
    const { ownerId } = c.var;
    if (busyOwners.has(ownerId)) return errorResponse(c, 429, ANOTHER_REQUEST);
    busyOwners.add(ownerId);
    try {
      await next();
    } finally {
      busyOwners.delete(ownerId);
    }
  });

  /** Before the body is read, so refused uploads take up no memory. */
  const limitTransfers = createMiddleware<Env>(async (c, next) => {
    if (transfers >= limits.transfersAtOnce) return errorResponse(c, 429, SERVER_BUSY);
    transfers += 1;
    try {
      await next();
    } finally {
      transfers -= 1;
    }
  });

  app.get('/api/health', (c) => c.json({ ok: true }));

  app.post(
    '/api/owners',
    bodyLimit({ maxSize: MAX_NEW_KEY_BYTES, onError: (c) => errorResponse(c, 400, BAD_NEW_KEY) }),
    async (c) => {
      if (!tryMakeKey()) {
        return errorResponse(c, 429, 'Sorry, server’s busy. If this keeps happening the dev will get a thicker server. Try again later.');
      }
      const body: unknown = await c.req.json().catch(() => undefined);
      const { loginToken, wrappedDataKey } = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
      if (!isLoginToken(loginToken) || !isCiphertext(wrappedDataKey)) return errorResponse(c, 400, BAD_NEW_KEY);
      try {
        await createOwner(pool, loginToken, wrappedDataKey);
      } catch (error) {
        if (error instanceof TokenTakenError) return errorResponse(c, 409, error.message);
        throw error;
      }
      return c.json({}, 201);
    },
  );

  app.get('/api/owners/me', async (c) => {
    const usage = await getOwnerUsage(pool, c.var.ownerId);
    if (!usage) return errorResponse(c, 401, UNKNOWN_KEY); // deleted since the middleware found it
    return c.json({ ...usage, quotaBytes: limits.ownerQuotaBytes });
  });

  app.delete('/api/owners/me', oneAtATime, async (c) => {
    await deleteOwner(pool, c.var.ownerId, imageStore);
    return c.body(null, 204);
  });

  app.get('/api/campaigns', async (c) => c.json(await listCampaigns(pool, c.var.ownerId)));

  app.get('/api/campaigns/:id', oneAtATime, limitTransfers, async (c) => {
    const id = c.req.param('id');
    const backup = isUuid(id) ? await getCampaignBackup(pool, c.var.ownerId, id, imageStore) : undefined;
    if (!backup) return errorResponse(c, 404, NO_BACKUP);
    return c.body(new Uint8Array(backupToZip(backup)), 200, { 'Content-Type': 'application/zip' });
  });

  app.put(
    '/api/campaigns/:id',
    oneAtATime,
    limitTransfers,
    bodyLimit({
      maxSize: MAX_UPLOAD_BYTES,
      onError: (c) => errorResponse(c, 413, 'This campaign is too large to back up (the limit is 50 MB for now. it will probably increase).'),
    }),
    async (c) => {
      const bytes = new Uint8Array(await c.req.arrayBuffer());
      let backup;
      try {
        backup = backupFromZip(bytes);
        checkEncrypted(backup);
      } catch (error) {
        if (error instanceof BackupTooLargeError) return errorResponse(c, 413, error.message);
        if (error instanceof BackupFormatError) return errorResponse(c, 400, error.message);
        throw error;
      }
      const id = c.req.param('id');
      if (backup.campaign.id !== id) return errorResponse(c, 400, 'This backup is of a different campaign. If this happened on accident, it’s kind of a big deal, please let the dev know.');

      try {
        await saveCampaignBackup(pool, c.var.ownerId, backup, storedBytes(backup), limits, imageStore);
      } catch (error) {
        if (error instanceof QuotaExceededError) return errorResponse(c, 413, error.message);
        if (error instanceof ServerFullError) return errorResponse(c, 507, error.message);
        if (error instanceof RecordsTakenError) return errorResponse(c, 409, error.message);
        throw error;
      }
      return c.json(await getCampaignSummary(pool, c.var.ownerId, id));
    },
  );

  app.delete('/api/campaigns/:id', oneAtATime, async (c) => {
    const id = c.req.param('id');
    const deleted = isUuid(id) && (await deleteCampaign(pool, c.var.ownerId, id, imageStore));
    if (!deleted) return errorResponse(c, 404, NO_BACKUP);
    return c.body(null, 204);
  });

  app.notFound((c) => errorResponse(c, 404, 'Not found.'));
  app.onError((error, c) => {
    // Some of Hono's middleware reports a bad request by throwing its response.
    if (error instanceof HTTPException) return error.getResponse();
    console.error(error);
    return errorResponse(c, 500, 'Something went wrong on the server. Nothing was changed.');
  });

  return app;
}
