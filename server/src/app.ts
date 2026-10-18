// The HTTP API. Kept apart from index.ts so the tests can call the routes
// directly, without opening a port.
//
//   GET    /api/health          { ok: true }, no token needed
//   GET    /api/campaigns       summaries of every stored campaign
//   GET    /api/campaigns/:id   the campaign's backup zip
//   PUT    /api/campaigns/:id   store a backup zip (replaces what was stored)
//   DELETE /api/campaigns/:id   delete the stored copy
//
// Everything except the health check needs "Authorization: Bearer <SYNC_TOKEN>".
// Errors are JSON: { "error": "<message for the user>" }.

import { Hono, type Context } from 'hono';
import { bearerAuth } from 'hono/bearer-auth';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { HTTPException } from 'hono/http-exception';
import type pg from 'pg';
import { backupFromZip, backupToZip, BackupFormatError, isUuid } from './backupFormat.js';
import {
  deleteCampaign,
  getCampaignBackup,
  getCampaignSummary,
  listCampaigns,
  RecordsTakenError,
  saveCampaignBackup,
} from './db.js';

/** Largest backup the server accepts. Map images make up most of a backup. */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export interface AppOptions {
  pool: pg.Pool;
  /** The shared secret every request (except the health check) must send. */
  syncToken: string;
  /** Origins the app is served from, e.g. "https://ac-notes.vercel.app". Browsers block the rest. */
  clientOrigins: string[];
}

function errorResponse(c: Context, status: 400 | 401 | 404 | 409 | 413 | 500, error: string) {
  return c.json({ error }, status);
}

export function createApp({ pool, syncToken, clientOrigins }: AppOptions): Hono {
  const app = new Hono();

  // First, so the browser's preflight requests are answered before the token is checked.
  app.use(
    '/api/*',
    cors({
      origin: clientOrigins,
      allowMethods: ['GET', 'PUT', 'DELETE'],
      allowHeaders: ['Authorization', 'Content-Type'],
      maxAge: 600,
    }),
  );

  app.get('/api/health', (c) => c.json({ ok: true }));

  const wrongToken = { message: { error: 'The sync token is missing or wrong.' } };
  const requireToken = bearerAuth({
    token: syncToken,
    noAuthenticationHeader: wrongToken,
    invalidAuthenticationHeader: wrongToken,
    invalidToken: wrongToken,
  });
  app.use('/api/campaigns', requireToken);
  app.use('/api/campaigns/*', requireToken);

  app.get('/api/campaigns', async (c) => c.json(await listCampaigns(pool)));

  app.get('/api/campaigns/:id', async (c) => {
    const id = c.req.param('id');
    const backup = isUuid(id) ? await getCampaignBackup(pool, id) : undefined;
    if (!backup) return errorResponse(c, 404, 'There is no cloud backup of this campaign.');
    return c.body(new Uint8Array(backupToZip(backup)), 200, { 'Content-Type': 'application/zip' });
  });

  app.put(
    '/api/campaigns/:id',
    bodyLimit({
      maxSize: MAX_UPLOAD_BYTES,
      onError: (c) => errorResponse(c, 413, 'This campaign is too large to back up (the limit is 50 MB).'),
    }),
    async (c) => {
      const bytes = new Uint8Array(await c.req.arrayBuffer());
      let backup;
      try {
        backup = backupFromZip(bytes);
      } catch (error) {
        if (error instanceof BackupFormatError) return errorResponse(c, 400, error.message);
        throw error;
      }
      const id = c.req.param('id');
      if (backup.campaign.id !== id) return errorResponse(c, 400, 'This backup is of a different campaign.');

      try {
        await saveCampaignBackup(pool, backup, bytes.byteLength);
      } catch (error) {
        if (error instanceof RecordsTakenError) return errorResponse(c, 409, error.message);
        throw error;
      }
      return c.json(await getCampaignSummary(pool, id));
    },
  );

  app.delete('/api/campaigns/:id', async (c) => {
    const id = c.req.param('id');
    const deleted = isUuid(id) && (await deleteCampaign(pool, id));
    if (!deleted) return errorResponse(c, 404, 'There is no cloud backup of this campaign.');
    return c.body(null, 204);
  });

  app.notFound((c) => errorResponse(c, 404, 'Not found.'));
  app.onError((error, c) => {
    // Middleware such as bearerAuth reports a bad request by throwing its response.
    if (error instanceof HTTPException) return error.getResponse();
    console.error(error);
    return errorResponse(c, 500, 'Something went wrong on the server. Nothing was changed.');
  });

  return app;
}
