// The API against a real Postgres database (TEST_DATABASE_URL).

import { randomUUID } from 'node:crypto';
import { unzipSync, zipSync } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LIMITS, MAX_UPLOAD_BYTES } from '../src/app.js';
import { backupFromZip, backupToZip, MAX_UNZIPPED_BYTES, type CampaignBackup } from '../src/backupFormat.js';
import { formatBackupKey, generateBackupKey, hashBackupKey, normalizeBackupKey } from '../src/backupKey.js';
import { QuotaExceededError } from '../src/db.js';
import { migrate, SCHEMA_VERSION } from '../src/migrate.js';
import { makeBackup, ORIGIN, sampleCampaignZip, unpack, useTestApp } from './helpers.js';

const { app, pool, clock, makeApp, newKey, requestWith } = useTestApp();

/** The backup key most tests use: a new one for each test. */
let key: string;
beforeEach(async () => {
  key = await newKey();
});

function request(path: string, init: RequestInit = {}) {
  return requestWith(key, path, init);
}

function put(id: string, zip: Uint8Array, as = key, target = app) {
  const init = { method: 'PUT', body: zip, headers: { 'Content-Type': 'application/zip' } };
  return requestWith(as, `/api/campaigns/${id}`, init, target);
}

async function download(id: string, as = key): Promise<Uint8Array> {
  const response = await requestWith(as, `/api/campaigns/${id}`);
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

describe('backup keys', () => {
  it('are made on request, and work right away', async () => {
    const response = await app.request('/api/owners', { method: 'POST' });
    expect(response.status).toBe(201);
    const { key: made } = (await response.json()) as { key: string };
    expect(made).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);

    const me = await requestWith(made, '/api/owners/me');
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({
      createdAt: expect.any(String),
      usedBytes: 0,
      quotaBytes: DEFAULT_LIMITS.ownerQuotaBytes,
      campaignCount: 0,
    });
    expect((await requestWith(made, '/api/campaigns')).status).toBe(200);
  });

  it('are stored only as a hash', async () => {
    const normalized = normalizeBackupKey(key) ?? '';
    const owners = await pool.query<{ key_hash: Buffer }>('SELECT * FROM owners');
    expect(owners.rows).toHaveLength(1);
    expect(owners.rows[0]?.key_hash.equals(hashBackupKey(normalized))).toBe(true);
    const everything = JSON.stringify(owners.rows);
    expect(everything).not.toContain(normalized);
    expect(everything).not.toContain(key);
  });

  it('may be sent typed loosely', async () => {
    const loose = key.toLowerCase().replace(/-/g, ' ');
    expect((await requestWith(loose, '/api/owners/me')).status).toBe(200);
  });

  it('are required: missing, malformed, and unknown keys get 401 everywhere', async () => {
    await put(sampleId, sampleCampaignZip());
    const routes: [string, string][] = [
      ['GET', '/api/owners/me'],
      ['DELETE', '/api/owners/me'],
      ['GET', '/api/campaigns'],
      ['GET', `/api/campaigns/${sampleId}`],
      ['PUT', `/api/campaigns/${sampleId}`],
      ['DELETE', `/api/campaigns/${sampleId}`],
    ];
    const unknownKey = formatBackupKey(generateBackupKey());
    for (const authorization of [undefined, 'Bearer not-a-key', `Bearer ${unknownKey}`, `Basic ${key}`]) {
      for (const [method, path] of routes) {
        const headers: Record<string, string> = authorization ? { Authorization: authorization } : {};
        const body = method === 'PUT' ? sampleCampaignZip() : undefined;
        const response = await app.request(path, { method, headers, body });
        expect(response.status, `${method} ${path} with ${authorization}`).toBe(401);
        expect(await errorOf(response)).toBe('This backup key isn’t recognized. Check it and try again.');
      }
    }
    expect(await countRows()).toMatchObject({ campaigns: 1 });
  });

  it('are made at most keysPerHour times an hour, for everyone together', async () => {
    const limited = makeApp({ keysPerHour: 3 });
    for (let index = 0; index < 3; index++) await newKey(limited);

    const refused = await limited.request('/api/owners', { method: 'POST' });
    expect(refused.status).toBe(429);
    expect(await errorOf(refused)).toContain('Try again later');

    clock.now += 30 * 60 * 1000; // half an hour later: the three keys still count
    expect((await limited.request('/api/owners', { method: 'POST' })).status).toBe(429);

    clock.now += 30 * 60 * 1000 + 1; // more than an hour after the first three
    expect((await limited.request('/api/owners', { method: 'POST' })).status).toBe(201);
  });

  it('can be deleted with all of their backups', async () => {
    const other = await newKey();
    await put(sampleId, sampleCampaignZip());
    await put(sampleId, sampleCampaignZip(), other);

    expect((await request('/api/owners/me', { method: 'DELETE' })).status).toBe(204);

    expect((await request('/api/campaigns')).status).toBe(401);
    // The other key's copy is still there.
    expect(await countRows()).toEqual({ campaigns: 1, notes: 14, maps: 3, pins: 9, images: 3 });
    expect((await requestWith(other, `/api/campaigns/${sampleId}`)).status).toBe(200);
  });
});

describe('cross-origin requests', () => {
  it('are allowed from the app’s origin, and only that origin', async () => {
    const preflight = (origin: string, method: string) =>
      app.request('/api/campaigns', {
        method: 'OPTIONS',
        headers: {
          Origin: origin,
          'Access-Control-Request-Method': method,
          'Access-Control-Request-Headers': 'authorization',
        },
      });
    const allowed = await preflight(ORIGIN, 'PUT');
    expect(allowed.status).toBe(204);
    expect(allowed.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(allowed.headers.get('Access-Control-Allow-Headers')?.toLowerCase()).toContain('authorization');
    expect(allowed.headers.get('Access-Control-Allow-Methods')).toContain('POST');

    const other = await preflight('https://evil.example', 'PUT');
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
    const pins = await pool.query(
      'SELECT x, y, target_kind, target_url, label, ignore_scroll_zoom FROM pins ORDER BY x',
    );
    expect(pins.rows).toEqual([
      { x: 0, y: 100, target_kind: 'url', target_url: 'https://example.com/', label: null, ignore_scroll_zoom: false },
      { x: 12.5, y: 99.99, target_kind: 'note', target_url: null, label: null, ignore_scroll_zoom: true },
      { x: 40, y: 60, target_kind: 'map', target_url: null, label: 'The city', ignore_scroll_zoom: false },
    ]);
    const notes = await pool.query("SELECT title, fields->>'status' AS status FROM notes WHERE template = 'npc'");
    expect(notes.rows).toEqual([{ title: 'Volo', status: 'alive' }]);
  });

  it('stores lore notes', async () => {
    const backup = makeBackup();
    for (const note of backup.notes) note.template = 'lore';
    expect((await put(backup.campaign.id, backupToZip(backup))).status).toBe(200);
    expect(backupFromZip(await download(backup.campaign.id))).toEqual(backup);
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
    expect(await errorOf(response)).toBe(
      'This backup is of a different campaign. If this happened on accident, it’s kind of a big deal, please let the dev know.',
    );
  });

  it('refuses records that belong to another of the owner’s campaigns, and changes nothing', async () => {
    await put(sampleId, sampleCampaignZip());
    const before = await download(sampleId);

    // Another campaign that claims one of the sample campaign's notes.
    const thief = makeBackup();
    const [stolen] = backupFromZip(sampleCampaignZip()).notes;
    if (!stolen) throw new Error('expected a note');
    thief.notes.push({ ...stolen, campaignId: thief.campaign.id });
    const response = await put(thief.campaign.id, backupToZip(thief));

    expect(response.status).toBe(409);
    expect(await errorOf(response)).toBe(
      'Some records in this backup already belong to another of your online backups, ' +
        'so saving it would overwrite them.',
    )
    expect(await countRows()).toMatchObject({ campaigns: 1, notes: 14 });
    expect(unpack(await download(sampleId))).toEqual(unpack(before));
  });

  it('refuses uploads over the size limit', async () => {
    const response = await put(sampleId, new Uint8Array(MAX_UPLOAD_BYTES + 1));
    expect(response.status).toBe(413);
    expect(await errorOf(response)).toContain('too large');
  });

  it('refuses uploads that unzip to more than the limit', async () => {
    const zeros = new Uint8Array(MAX_UNZIPPED_BYTES + 1);
    const zip = zipSync({ ...unzipSync(sampleCampaignZip()), 'images/big.png': [zeros, { level: 9 }] });
    const response = await put(sampleId, zip);
    expect(response.status).toBe(413);
    expect(await errorOf(response)).toBe('This campaign is too large to back up (it unpacks to more than 100 MB).');
    expect(await countRows()).toMatchObject({ campaigns: 0 });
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

describe('isolation between backup keys', () => {
  it('keeps one key’s campaigns away from another key', async () => {
    const other = await newKey();
    await put(sampleId, sampleCampaignZip());

    expect(await (await requestWith(other, '/api/campaigns')).json()).toEqual([]);
    expect((await requestWith(other, `/api/campaigns/${sampleId}`)).status).toBe(404);
    expect((await requestWith(other, `/api/campaigns/${sampleId}`, { method: 'DELETE' })).status).toBe(404);
    expect(await countRows()).toMatchObject({ campaigns: 1 });

    // Uploading the same campaign id makes the other key's own copy, and leaves this one alone.
    const before = await download(sampleId);
    const renamed = backupFromZip(sampleCampaignZip());
    renamed.campaign.name = 'Someone else’s copy';
    expect((await put(sampleId, backupToZip(renamed), other)).status).toBe(200);
    expect(unpack(await download(sampleId))).toEqual(unpack(before));
    expect(backupFromZip(await download(sampleId, other)).campaign.name).toBe('Someone else’s copy');
    expect(await countRows()).toEqual({ campaigns: 2, notes: 28, maps: 6, pins: 18, images: 6 });
  });

  it('lets two keys store the same backup', async () => {
    const other = await newKey();
    expect((await put(sampleId, sampleCampaignZip())).status).toBe(200);
    expect((await put(sampleId, sampleCampaignZip(), other)).status).toBe(200);
    expect(unpack(await download(sampleId, other))).toEqual(unpack(sampleCampaignZip()));

    // Deleting one copy leaves the other.
    expect((await request(`/api/campaigns/${sampleId}`, { method: 'DELETE' })).status).toBe(204);
    expect(unpack(await download(sampleId, other))).toEqual(unpack(sampleCampaignZip()));
  });

  it('records when each key last uploaded', async () => {
    await pool.query("UPDATE owners SET last_used_at = '2026-01-01'");
    await put(sampleId, sampleCampaignZip());
    const result = await pool.query<{ last_used_at: Date }>('SELECT last_used_at FROM owners');
    expect(result.rows[0]?.last_used_at.getTime()).toBeGreaterThan(Date.parse('2026-01-02'));
  });
});

describe('storage quotas', () => {
  const sampleSize = sampleCampaignZip().byteLength;
  const small = makeBackup();
  const smallZip = backupToZip(small);

  it('keep each key under its quota, without counting a replaced copy twice', async () => {
    const limited = makeApp({ ownerQuotaBytes: sampleSize + smallZip.byteLength - 1 });
    expect((await put(sampleId, sampleCampaignZip(), key, limited)).status).toBe(200);

    const refused = await put(small.campaign.id, smallZip, key, limited);
    expect(refused.status).toBe(413);
    expect(await errorOf(refused)).toMatch(/^Your online backups are full \(.+\)\. Delete some backups to make room/);
    expect(await countRows()).toMatchObject({ campaigns: 1 });

    // Replacing the stored copy fits: its old size doesn't count.
    expect((await put(sampleId, sampleCampaignZip(), key, limited)).status).toBe(200);
    // Another key has its own quota.
    expect((await put(small.campaign.id, smallZip, await newKey(), limited)).status).toBe(200);
  });

  it('say how big the quota is', () => {
    expect(new QuotaExceededError(DEFAULT_LIMITS.ownerQuotaBytes).message).toBe(
      'Your online backups are full (100 MB). Delete some backups to make room.',
    );
  });

  it('keep the whole server under its cap', async () => {
    const limited = makeApp({ totalQuotaBytes: sampleSize + smallZip.byteLength - 1 });
    expect((await put(sampleId, sampleCampaignZip(), key, limited)).status).toBe(200);

    const refused = await put(small.campaign.id, smallZip, await newKey(), limited);
    expect(refused.status).toBe(507);
    expect(await errorOf(refused)).toBe(
      'The backup server is full right now. Your browser’s storage is unaffected. Consider backing it up yourself.',
    );
    expect((await put(sampleId, sampleCampaignZip(), key, limited)).status).toBe(200);
  });

  it('are reported with the key’s usage', async () => {
    await put(sampleId, sampleCampaignZip());
    await put(small.campaign.id, smallZip);
    await put(sampleId, sampleCampaignZip(), await newKey()); // another key's backups don't count
    expect(await (await request('/api/owners/me')).json()).toEqual({
      createdAt: expect.any(String),
      usedBytes: sampleSize + smallZip.byteLength,
      quotaBytes: DEFAULT_LIMITS.ownerQuotaBytes,
      campaignCount: 2,
    });
  });
});

describe('migrations', () => {
  async function schemaVersion(): Promise<number | undefined> {
    const result = await pool.query<{ version: number }>('SELECT version FROM schema_version');
    return result.rows[0]?.version;
  }

  it('replace the tables from before versioned migrations', async () => {
    // A database as the first version of the server left it (abridged): no owners, no schema_version.
    await pool.query('DROP TABLE IF EXISTS schema_version, owners, campaigns, notes, maps, pins, images CASCADE');
    await pool.query(`
      CREATE TABLE campaigns (id uuid PRIMARY KEY, name text NOT NULL, favorite_note_ids uuid[] NOT NULL,
        recent_note_ids uuid[] NOT NULL, active_session_id uuid, exported_at timestamptz,
        size_bytes integer NOT NULL, updated_at timestamptz NOT NULL);
      CREATE TABLE notes (id uuid PRIMARY KEY, campaign_id uuid NOT NULL REFERENCES campaigns (id) ON DELETE CASCADE,
        title text NOT NULL);
      INSERT INTO campaigns VALUES ('${sampleId}', 'Old', '{}', '{}', NULL, NULL, 10, now());
      INSERT INTO notes VALUES ('${randomUUID()}', '${sampleId}', 'Old note');`);

    await migrate(pool);

    expect(await schemaVersion()).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBe(4);
    expect(await countRows()).toEqual({ campaigns: 0, notes: 0, maps: 0, pins: 0, images: 0 });
    const columns = await pool.query(
      "SELECT 1 FROM information_schema.columns WHERE table_name = 'notes' AND column_name = 'owner_id'",
    );
    expect(columns.rowCount).toBe(1);
    // The new tables work.
    const fresh = await newKey();
    expect((await put(sampleId, sampleCampaignZip(), fresh)).status).toBe(200);
  });

  it('adds the ignore scroll zoom flag to pins stored before it', async () => {
    await put(sampleId, sampleCampaignZip());
    // Back to version 2, which had no such column (and no R2 images).
    await pool.query('ALTER TABLE pins DROP COLUMN ignore_scroll_zoom');
    await pool.query(`ALTER TABLE images DROP CONSTRAINT images_bytes_or_object_key, DROP COLUMN object_key,
      ALTER COLUMN bytes SET NOT NULL`);
    await pool.query('UPDATE schema_version SET version = 2');

    await migrate(pool);

    expect(await schemaVersion()).toBe(SCHEMA_VERSION);
    const flags = await pool.query('SELECT DISTINCT ignore_scroll_zoom FROM pins');
    expect(flags.rows).toEqual([{ ignore_scroll_zoom: false }]);
    expect(await countRows()).toMatchObject({ pins: 9 });
  });

  it('can run again without changing stored data', async () => {
    await put(sampleId, sampleCampaignZip());
    await migrate(pool);
    expect(await schemaVersion()).toBe(SCHEMA_VERSION);
    expect(await countRows()).toEqual({ campaigns: 1, notes: 14, maps: 3, pins: 9, images: 3 });
    expect((await request('/api/owners/me')).status).toBe(200);
  });
});
