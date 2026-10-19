// The API against a real Postgres database (TEST_DATABASE_URL).

import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { MAX_UPLOAD_BYTES } from '../src/app.js';
import { backupFromZip, backupToZip, type CampaignBackup } from '../src/backupFormat.js';
import { migrate } from '../src/migrate.js';
import { makeBackup, ORIGIN, sampleCampaignZip, unpack, useTestApp } from './helpers.js';

const { app, pool, request } = useTestApp();

function put(id: string, zip: Uint8Array) {
  return request(`/api/campaigns/${id}`, { method: 'PUT', body: zip, headers: { 'Content-Type': 'application/zip' } });
}

async function download(id: string): Promise<Uint8Array> {
  const response = await request(`/api/campaigns/${id}`);
  expect(response.status).toBe(200);
  expect(response.headers.get('Content-Type')).toBe('application/zip');
  return new Uint8Array(await response.arrayBuffer());
}

/** The message of an error response. */
async function errorOf(response: Response): Promise<string> {
  const body = (await response.json()) as { error: string };
  return body.error;
}

/** How many rows each table holds. */
async function countRows() {
  const result = await pool.query<Record<string, number>>(`
    SELECT (SELECT count(*) FROM campaigns)::int AS campaigns, (SELECT count(*) FROM notes)::int AS notes,
           (SELECT count(*) FROM maps)::int AS maps, (SELECT count(*) FROM pins)::int AS pins,
           (SELECT count(*) FROM images)::int AS images`);
  return result.rows[0];
}

const sampleId = backupFromZip(sampleCampaignZip()).campaign.id;

describe('health check', () => {
  it('answers without a token', async () => {
    const response = await app.request('/api/health');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });
});

describe('access control', () => {
  it('refuses requests without the right token', async () => {
    for (const authorization of [undefined, 'Bearer wrong-token-0123456789', 'Basic abc']) {
      const headers: Record<string, string> = authorization ? { Authorization: authorization } : {};
      const response = await app.request('/api/campaigns', { headers });
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(response.status).toBeLessThan(402);
      expect(await errorOf(response)).toBe('The sync token is missing or wrong.');
    }
    const putResponse = await app.request(`/api/campaigns/${sampleId}`, { method: 'PUT', body: sampleCampaignZip() });
    expect(putResponse.status).toBe(401);
    expect(await countRows()).toMatchObject({ campaigns: 0 });
  });

  it('lets the app’s origin make requests, and only that origin', async () => {
    const preflight = (origin: string) =>
      app.request('/api/campaigns', {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': 'PUT',
          'Access-Control-Request-Headers': 'authorization',
        },
      });
    const allowed = await preflight(ORIGIN);
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(allowed.headers.get('Access-Control-Allow-Headers')?.toLowerCase()).toContain('authorization');

    const other = await preflight('https://evil.example');
    expect(other.headers.get('Access-Control-Allow-Origin')).toBeNull();

    const list = await request('/api/campaigns', { headers: { Origin: ORIGIN } });
    expect(list.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
  });
});

describe('backing up and restoring', () => {
  it('gives back exactly the backup the app uploaded', async () => {
    const zip = sampleCampaignZip();
    const response = await put(sampleId, zip);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      id: sampleId,
      name: 'Sample: The Emberreach',
      sizeBytes: zip.byteLength,
      noteCount: 14,
      mapCount: 3,
    });
    expect(await countRows()).toEqual({ campaigns: 1, notes: 14, maps: 3, pins: 9, images: 3 });

    const original = unpack(zip);
    const restored = unpack(await download(sampleId));
    expect(restored.manifest).toEqual(original.manifest);
    expect(restored.files).toEqual(original.files);
  });

  it('round-trips every optional property and awkward text', async () => {
    const backup = makeBackup();
    expect((await put(backup.campaign.id, backupToZip(backup))).status).toBe(200);
    expect(backupFromZip(await download(backup.campaign.id))).toEqual(backup);
  });

  it('stores records in real columns', async () => {
    const backup = makeBackup();
    await put(backup.campaign.id, backupToZip(backup));
    const pins = await pool.query('SELECT x, y, target_kind, target_url, label FROM pins ORDER BY x');
    expect(pins.rows).toEqual([
      { x: 0, y: 100, target_kind: 'url', target_url: 'https://example.com/', label: null },
      { x: 12.5, y: 99.99, target_kind: 'note', target_url: null, label: null },
      { x: 40, y: 60, target_kind: 'map', target_url: null, label: 'The city' },
    ]);
    const notes = await pool.query("SELECT title, fields->>'status' AS status FROM notes WHERE template = 'npc'");
    expect(notes.rows).toEqual([{ title: 'Volo', status: 'alive' }]);
  });

  it('replaces the stored copy as a whole', async () => {
    const backup = makeBackup();
    await put(backup.campaign.id, backupToZip(backup));
    const smaller: CampaignBackup = {
      ...backup,
      campaign: { ...backup.campaign, name: 'Renamed' },
      notes: backup.notes.slice(0, 1),
      pins: [],
    };
    expect((await put(backup.campaign.id, backupToZip(smaller))).status).toBe(200);

    expect(backupFromZip(await download(backup.campaign.id))).toEqual(smaller);
    expect(await countRows()).toEqual({ campaigns: 1, notes: 1, maps: 2, pins: 0, images: 2 });
  });

  it('lists stored campaigns by name, with their sizes', async () => {
    const backup = makeBackup();
    const zip = backupToZip(backup);
    await put(backup.campaign.id, zip);
    await put(sampleId, sampleCampaignZip());

    const response = await request('/api/campaigns');
    expect(response.status).toBe(200);
    const list = await response.json();
    expect(list).toEqual([
      expect.objectContaining({ id: sampleId, noteCount: 14, mapCount: 3 }),
      {
        id: backup.campaign.id,
        name: backup.campaign.name,
        exportedAt: '2026-10-13T18:04:00.000Z',
        updatedAt: expect.any(String),
        sizeBytes: zip.byteLength,
        noteCount: 2,
        mapCount: 2,
      },
    ]);
  });

  it('deletes a stored campaign with everything in it', async () => {
    const backup = makeBackup();
    await put(backup.campaign.id, backupToZip(backup));
    await put(sampleId, sampleCampaignZip());

    const response = await request(`/api/campaigns/${backup.campaign.id}`, { method: 'DELETE' });
    expect(response.status).toBe(204);
    expect((await request(`/api/campaigns/${backup.campaign.id}`)).status).toBe(404);
    // Only the sample campaign is left.
    expect(await countRows()).toEqual({ campaigns: 1, notes: 14, maps: 3, pins: 9, images: 3 });
    expect((await request(`/api/campaigns/${backup.campaign.id}`, { method: 'DELETE' })).status).toBe(404);
  });
});

describe('refused uploads', () => {
  it('refuses files that are not valid backups, and stores nothing', async () => {
    const response = await put(sampleId, new TextEncoder().encode('not a zip'));
    expect(response.status).toBe(400);
    expect(await errorOf(response)).toBe('This file isn’t a zip file.');
    expect(await countRows()).toMatchObject({ campaigns: 0 });
  });

  it('refuses a backup of a different campaign than the URL says', async () => {
    const response = await put(randomUUID(), sampleCampaignZip());
    expect(response.status).toBe(400);
    expect(await errorOf(response)).toBe('This backup is of a different campaign.');
  });

  it('refuses records that belong to another campaign, and changes nothing', async () => {
    await put(sampleId, sampleCampaignZip());
    const before = await download(sampleId);

    // Another campaign that claims one of the sample campaign's notes.
    const thief = makeBackup();
    const [stolen] = backupFromZip(sampleCampaignZip()).notes;
    if (!stolen) throw new Error('expected a note');
    thief.notes.push({ ...stolen, campaignId: thief.campaign.id });
    const response = await put(thief.campaign.id, backupToZip(thief));

    expect(response.status).toBe(409);
    expect(await errorOf(response)).toContain('already belong to another campaign');
    expect(await countRows()).toMatchObject({ campaigns: 1, notes: 14 });
    expect(unpack(await download(sampleId))).toEqual(unpack(before));
  });

  it('refuses uploads over the size limit', async () => {
    const response = await put(sampleId, new Uint8Array(MAX_UPLOAD_BYTES + 1));
    expect(response.status).toBe(413);
    expect(await errorOf(response)).toContain('too large');
  });

  it('answers 404 for campaigns that are not stored', async () => {
    expect((await request(`/api/campaigns/${randomUUID()}`)).status).toBe(404);
    expect((await request('/api/campaigns/not-a-uuid')).status).toBe(404);
    expect((await request('/api/somewhere-else')).status).toBe(404);
  });
});

describe('database connections', () => {
  it('survive the database closing an idle connection', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    // Without a listener, an 'error' event would throw (and crash the server).
    expect(() => pool.emit('error', new Error('terminating connection due to administrator command'))).not.toThrow();
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });
});

describe('migrations', () => {
  it('can run again without changing stored data', async () => {
    await put(sampleId, sampleCampaignZip());
    await migrate(pool);
    expect(await countRows()).toEqual({ campaigns: 1, notes: 14, maps: 3, pins: 9, images: 3 });
  });
});
