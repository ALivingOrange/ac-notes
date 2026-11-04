// The API against a real Postgres database (TEST_DATABASE_URL).

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { unzipSync, zipSync } from 'fflate';
import pg from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_LIMITS, MAX_UPLOAD_BYTES, type Limits } from '../src/app.js';
import { backupFromZip, backupToZip, MAX_UNZIPPED_BYTES, storedBytes, type CampaignBackup } from '../src/backupFormat.js';
import { createPool, inRequestTransaction, inTransaction, QuotaExceededError } from '../src/db.js';
import { createMemoryStore, type ImageStore } from '../src/imageStore.js';
import { hashLoginToken } from '../src/loginToken.js';
import { migrate, MIGRATIONS, SCHEMA_VERSION } from '../src/migrate.js';
import {
  encryptedSampleZip,
  fakeEncrypt,
  makeBackup,
  newLoginToken,
  ORIGIN,
  registerKey,
  unpack,
  useTestApp,
  WRAPPED_DATA_KEY,
} from './helpers.js';

const { app, pool, clock, makeApp, newKey, requestWith } = useTestApp();

/** The login token of the backup key most tests use: a new one for each test. */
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

const sampleId = backupFromZip(encryptedSampleZip()).campaign.id;

describe('health check', () => {
  it('answers without a token', async () => {
    const response = await app.request('/api/health');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });
});

describe('backup keys', () => {
  it('are registered on request, and work right away', async () => {
    const token = newLoginToken();
    const response = await registerKey(token, app);
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({});

    const me = await requestWith(token, '/api/owners/me');
    expect(me.status).toBe(200);
    expect(await me.json()).toEqual({
      createdAt: expect.any(String),
      usedBytes: 0,
      quotaBytes: DEFAULT_LIMITS.ownerQuotaBytes,
      campaignCount: 0,
      wrappedDataKey: WRAPPED_DATA_KEY,
    });
    expect((await requestWith(token, '/api/campaigns')).status).toBe(200);
  });

  it('are known only by their login token’s hash', async () => {
    const owners = await pool.query<{ key_hash: Buffer }>('SELECT * FROM owners');
    expect(owners.rows).toHaveLength(1);
    expect(owners.rows[0]?.key_hash.equals(hashLoginToken(key))).toBe(true);
    expect(JSON.stringify(owners.rows)).not.toContain(key);
  });

  it('refuse registrations without a login token and an encrypted data key, and store nothing', async () => {
    const token = newLoginToken();
    const badRequests: RequestInit[] = [
      { method: 'POST' },
      { method: 'POST', body: 'not json' },
      { method: 'POST', body: JSON.stringify([token, WRAPPED_DATA_KEY]) },
      { method: 'POST', body: JSON.stringify({ loginToken: token, wrappedDataKey: WRAPPED_DATA_KEY, pad: 'x'.repeat(5000) }) },
    ];
    for (const init of badRequests) {
      const response = await app.request('/api/owners', init);
      expect(response.status, String(init.body).slice(0, 40)).toBe(400);
    }
    for (const [loginToken, wrappedDataKey] of [
      [undefined, WRAPPED_DATA_KEY],
      [token.toUpperCase(), WRAPPED_DATA_KEY],
      ['7KQ2-M9XD-A1B2-C3D4-E5F6-G7H8-J9K0-MNPQ', WRAPPED_DATA_KEY],
      [token, null],
      [token, 'not encrypted'],
      [token, 'e1:'],
    ]) {
      const response = await registerKey(loginToken, app, wrappedDataKey);
      expect(response.status, `${loginToken} ${wrappedDataKey}`).toBe(400);
      expect(await errorOf(response)).toBe(
        'The backup server couldn’t read the new backup key. Reload the app, then try again.',
      );
    }
    const owners = await pool.query('SELECT count(*)::int AS count FROM owners');
    expect(owners.rows[0]).toEqual({ count: 1 }); // the key from beforeEach
  });

  it('refuse a login token that is already registered', async () => {
    const response = await registerKey(key, app);
    expect(response.status).toBe(409);
    expect(await errorOf(response)).toBe('This backup key is already in use. Reload the app, then try again.');
  });

  it('are required: missing, malformed, and unknown keys get 401 everywhere', async () => {
    await put(sampleId, encryptedSampleZip());
    const routes: [string, string][] = [
      ['GET', '/api/owners/me'],
      ['DELETE', '/api/owners/me'],
      ['GET', '/api/campaigns'],
      ['GET', `/api/campaigns/${sampleId}`],
      ['PUT', `/api/campaigns/${sampleId}`],
      ['DELETE', `/api/campaigns/${sampleId}`],
    ];
    const unknownToken = newLoginToken();
    for (const authorization of [
      undefined,
      'Bearer not-a-token',
      `Bearer ${unknownToken}`,
      `Bearer ${key.toUpperCase()}`,
      `Basic ${key}`,
    ]) {
      for (const [method, path] of routes) {
        const headers: Record<string, string> = authorization ? { Authorization: authorization } : {};
        const body = method === 'PUT' ? encryptedSampleZip() : undefined;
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
    expect((await registerKey(newLoginToken(), limited)).status).toBe(201);
  });

  it('can be deleted with all of their backups', async () => {
    const other = await newKey();
    await put(sampleId, encryptedSampleZip());
    await put(sampleId, encryptedSampleZip(), other);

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
    const zip = encryptedSampleZip();
    const response = await put(sampleId, zip);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      id: sampleId,
      name: fakeEncrypt('Sample: The Emberreach'),
      sizeBytes: storedBytes(backupFromZip(zip)),
      noteCount: 14,
      mapCount: 3,
    });
    expect(await countRows()).toEqual({ campaigns: 1, notes: 14, maps: 3, pins: 9, images: 3 });

    const original = unpack(zip);
    const restored = unpack(await download(sampleId));
    expect(restored.manifest).toEqual(original.manifest);
    expect(restored.files).toEqual(original.files);
  });

  it('round-trips every optional property', async () => {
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
    const url = fakeEncrypt('https://example.com/');
    expect(pins.rows).toEqual([
      { x: 0, y: 100, target_kind: 'url', target_url: url, label: null, ignore_scroll_zoom: false },
      { x: 12.5, y: 99.99, target_kind: 'note', target_url: null, label: null, ignore_scroll_zoom: true },
      { x: 40, y: 60, target_kind: 'map', target_url: null, label: fakeEncrypt('The city'), ignore_scroll_zoom: false },
    ]);
    const notes = await pool.query("SELECT title, fields->>'status' AS status FROM notes WHERE template = 'npc'");
    expect(notes.rows).toEqual([{ title: fakeEncrypt('Volo'), status: fakeEncrypt('"alive"') }]);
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
      campaign: { ...backup.campaign, name: fakeEncrypt('Renamed') },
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
    await put(sampleId, encryptedSampleZip());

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
        sizeBytes: storedBytes(backupFromZip(zip)),
        noteCount: 2,
        mapCount: 2,
      },
    ]);
  });

  it('deletes a stored campaign with everything in it', async () => {
    const backup = makeBackup();
    await put(backup.campaign.id, backupToZip(backup));
    await put(sampleId, encryptedSampleZip());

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

  it('refuses backups whose text isn’t encrypted, and stores nothing', async () => {
    const changes: [string, (backup: CampaignBackup) => void][] = [
      ['campaign name', (backup) => (backup.campaign.name = 'Plain')],
      ['note title', (backup) => (backup.notes[0]!.title = 'Plain')],
      ['alias', (backup) => backup.notes[0]!.aliases.push('Plain')],
      ['text field', (backup) => (backup.notes[0]!.fields.status = 'alive')],
      ['link field', (backup) => (backup.notes[0]!.fields.location = { kind: 'note', id: randomUUID() })],
      ['body', (backup) => (backup.notes[0]!.body = '')],
      ['map title', (backup) => (backup.maps[0]!.title = 'Plain')],
      ['pin label', (backup) => (backup.pins[0]!.label = 'Plain')],
      ['web link', (backup) => (backup.pins[0]!.target = { kind: 'url', url: 'https://example.com/' })],
      ['almost base64', (backup) => (backup.notes[0]!.body = 'e1:abc')],
    ];
    for (const [what, change] of changes) {
      const backup = makeBackup();
      change(backup);
      const response = await put(backup.campaign.id, backupToZip(backup));
      expect(response.status, what).toBe(400);
      expect(await errorOf(response)).toBe(
        'This backup isn’t encrypted, so it wasn’t saved. Reload the app to update it, then back up again.',
      );
    }
    expect(await countRows()).toMatchObject({ campaigns: 0 });
  });

  it('refuses a backup of a different campaign than the URL says', async () => {
    const response = await put(randomUUID(), encryptedSampleZip());
    expect(response.status).toBe(400);
    expect(await errorOf(response)).toBe(
      'This backup is of a different campaign. If this happened on accident, it’s kind of a big deal, please let the dev know.',
    );
  });

  it('refuses records that belong to another of the owner’s campaigns, and changes nothing', async () => {
    await put(sampleId, encryptedSampleZip());
    const before = await download(sampleId);

    // Another campaign that claims one of the sample campaign's notes.
    const thief = makeBackup();
    const [stolen] = backupFromZip(encryptedSampleZip()).notes;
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
    const zip = zipSync({ ...unzipSync(encryptedSampleZip()), 'images/big.png': [zeros, { level: 9 }] });
    const response = await put(sampleId, zip);
    expect(response.status).toBe(413);
    expect(await errorOf(response)).toBe('This campaign is too large to back up (it unpacks to more than 100 MB).');
    expect(await countRows()).toMatchObject({ campaigns: 0 });
  }, 30_000); // zipping 100 MB takes a few seconds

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
    await put(sampleId, encryptedSampleZip());

    expect(await (await requestWith(other, '/api/campaigns')).json()).toEqual([]);
    expect((await requestWith(other, `/api/campaigns/${sampleId}`)).status).toBe(404);
    expect((await requestWith(other, `/api/campaigns/${sampleId}`, { method: 'DELETE' })).status).toBe(404);
    expect(await countRows()).toMatchObject({ campaigns: 1 });

    // Uploading the same campaign id makes the other key's own copy, and leaves this one alone.
    const before = await download(sampleId);
    const renamed = backupFromZip(encryptedSampleZip());
    renamed.campaign.name = fakeEncrypt('Someone else’s copy');
    expect((await put(sampleId, backupToZip(renamed), other)).status).toBe(200);
    expect(unpack(await download(sampleId))).toEqual(unpack(before));
    expect(backupFromZip(await download(sampleId, other)).campaign.name).toBe(fakeEncrypt('Someone else’s copy'));
    expect(await countRows()).toEqual({ campaigns: 2, notes: 28, maps: 6, pins: 18, images: 6 });
  });

  it('lets two keys store the same backup', async () => {
    const other = await newKey();
    expect((await put(sampleId, encryptedSampleZip())).status).toBe(200);
    expect((await put(sampleId, encryptedSampleZip(), other)).status).toBe(200);
    expect(unpack(await download(sampleId, other))).toEqual(unpack(encryptedSampleZip()));

    // Deleting one copy leaves the other.
    expect((await request(`/api/campaigns/${sampleId}`, { method: 'DELETE' })).status).toBe(204);
    expect(unpack(await download(sampleId, other))).toEqual(unpack(encryptedSampleZip()));
  });

  it('records when each key last uploaded', async () => {
    await pool.query("UPDATE owners SET last_used_at = '2026-01-01'");
    await put(sampleId, encryptedSampleZip());
    const result = await pool.query<{ last_used_at: Date }>('SELECT last_used_at FROM owners');
    expect(result.rows[0]?.last_used_at.getTime()).toBeGreaterThan(Date.parse('2026-01-02'));
  });
});

describe('storage quotas', () => {
  const sampleSize = storedBytes(backupFromZip(encryptedSampleZip()));
  const small = makeBackup();
  const smallZip = backupToZip(small);
  const smallSize = storedBytes(backupFromZip(smallZip));

  it('keep each key under its quota, without counting a replaced copy twice', async () => {
    const limited = makeApp({ ownerQuotaBytes: sampleSize + smallSize - 1 });
    expect((await put(sampleId, encryptedSampleZip(), key, limited)).status).toBe(200);

    const refused = await put(small.campaign.id, smallZip, key, limited);
    expect(refused.status).toBe(413);
    expect(await errorOf(refused)).toMatch(/^Your online backups are full \(.+\)\. Delete some backups to make room/);
    expect(await countRows()).toMatchObject({ campaigns: 1 });

    // Replacing the stored copy fits: its old size doesn't count.
    expect((await put(sampleId, encryptedSampleZip(), key, limited)).status).toBe(200);
    // Another key has its own quota.
    expect((await put(small.campaign.id, smallZip, await newKey(), limited)).status).toBe(200);
  });

  it('count what is stored, not the size of the zip', async () => {
    // Zeros zip to a thousandth of their size, but are stored in full.
    const backup = makeBackup();
    backup.images[0]!.bytes = new Uint8Array(1024 * 1024);
    const zip = zipSync({ ...unzipSync(backupToZip(backup)) }, { level: 9 });
    const fullSize = storedBytes(backupFromZip(zip));
    expect(zip.byteLength).toBeLessThan(fullSize / 100);

    const limited = makeApp({ ownerQuotaBytes: fullSize - 1 });
    const refused = await put(backup.campaign.id, zip, key, limited);
    expect(refused.status).toBe(413);
    expect(await countRows()).toMatchObject({ campaigns: 0 });

    const accepted = await put(backup.campaign.id, zip);
    expect(await accepted.json()).toMatchObject({ sizeBytes: fullSize });
  });

  it('say how big the quota is', () => {
    expect(new QuotaExceededError(DEFAULT_LIMITS.ownerQuotaBytes).message).toBe(
      'Your online backups are full (100 MB). Delete some backups to make room.',
    );
  });

  it('keep the whole server under its cap', async () => {
    const limited = makeApp({ totalQuotaBytes: sampleSize + smallSize - 1 });
    expect((await put(sampleId, encryptedSampleZip(), key, limited)).status).toBe(200);

    const refused = await put(small.campaign.id, smallZip, await newKey(), limited);
    expect(refused.status).toBe(507);
    expect(await errorOf(refused)).toBe(
      'The backup server is full right now. Your browser’s storage is unaffected. Consider backing it up yourself.',
    );
    expect((await put(sampleId, encryptedSampleZip(), key, limited)).status).toBe(200);
  });

  it('are reported with the key’s usage', async () => {
    await put(sampleId, encryptedSampleZip());
    await put(small.campaign.id, smallZip);
    await put(sampleId, encryptedSampleZip(), await newKey()); // another key's backups don't count
    expect(await (await request('/api/owners/me')).json()).toEqual({
      createdAt: expect.any(String),
      usedBytes: sampleSize + smallSize,
      quotaBytes: DEFAULT_LIMITS.ownerQuotaBytes,
      campaignCount: 2,
      wrappedDataKey: WRAPPED_DATA_KEY,
    });
  });
});

describe('reading images in pieces', () => {
  const MB = 1024 * 1024;

  it.each([
    ['empty', 0],
    ['smaller than a piece', 1000],
    ['exactly one piece', MB],
    ['one byte over a piece', MB + 1],
    ['several pieces', 2 * MB + 12345],
  ])('gives back an image that is %s, byte for byte', async (_name, size) => {
    const backup = makeBackup();
    backup.images[0]!.bytes = randomBytes(size);
    const zip = backupToZip(backup);
    expect((await put(backup.campaign.id, zip)).status).toBe(200);

    const restored = backupFromZip(await download(backup.campaign.id));
    expect(Buffer.compare(restored.images[0]!.bytes, backup.images[0]!.bytes)).toBe(0);
    expect(Buffer.compare(restored.images[1]!.bytes, backup.images[1]!.bytes)).toBe(0);
  });

  it('never asks Postgres for more than a piece of an image at once', async () => {
    const backup = makeBackup();
    backup.images[0]!.bytes = randomBytes(3 * MB);
    expect((await put(backup.campaign.id, backupToZip(backup))).status).toBe(200);
    const inserted = await pool.query('SELECT max(octet_length(bytes))::int AS largest FROM images');
    expect(inserted.rows[0].largest).toBe(3 * MB);

    const spy = vi.spyOn(pg.Client.prototype, 'query');
    await download(backup.campaign.id);
    const asked = spy.mock.calls.map(([query]) => (typeof query === 'string' ? query : '')).join('\n');
    spy.mockRestore();
    expect(asked).toContain('substring(bytes FROM');
    expect(asked).not.toMatch(/SELECT[^;]*\bbytes,/);
  });
});

describe('requests at the same time', () => {
  const small = makeBackup();
  const smallZip = backupToZip(small);

  /** An app whose image store holds each upload until `release` is called. */
  function appHoldingUploads(limits?: Partial<Limits>) {
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    let started = () => {};
    const uploading = new Promise<void>((resolve) => (started = resolve));
    const { store } = createMemoryStore();
    const held: ImageStore = {
      ...store,
      put: async (...args) => {
        started();
        await released;
        await store.put(...args);
      },
    };
    return { target: makeApp(limits, held), uploading, release: () => release() };
  }

  it('lets a key run one change at a time, and is free again afterwards', async () => {
    const { target, uploading, release } = appHoldingUploads({ transfersAtOnce: 2 });
    const first = put(sampleId, encryptedSampleZip(), key, target);
    await uploading;

    const second = await put(small.campaign.id, smallZip, key, target);
    expect(second.status).toBe(429);
    expect(await errorOf(second)).toContain('still busy');
    const deleting = await requestWith(key, `/api/campaigns/${sampleId}`, { method: 'DELETE' }, target);
    expect(deleting.status).toBe(429);
    // Reading the list needs no turn.
    expect((await requestWith(key, '/api/campaigns', {}, target)).status).toBe(200);

    release();
    expect((await first).status).toBe(200);
    expect((await requestWith(key, `/api/campaigns/${sampleId}`, {}, target)).status).toBe(200);
  });

  it('limits uploads and restores for everyone together, and is free again afterwards', async () => {
    const { target, uploading, release } = appHoldingUploads({ transfersAtOnce: 1 });
    const other = await newKey(target);
    const first = put(sampleId, encryptedSampleZip(), key, target);
    await uploading;

    const refused = await put(small.campaign.id, smallZip, other, target);
    expect(refused.status).toBe(429);
    expect(await errorOf(refused)).toContain('busy');
    expect((await requestWith(other, `/api/campaigns/${sampleId}`, {}, target)).status).toBe(429);
    // Another key can still look at its list.
    expect((await requestWith(other, '/api/campaigns', {}, target)).status).toBe(200);

    release();
    expect((await first).status).toBe(200);
    expect((await put(small.campaign.id, smallZip, other, target)).status).toBe(200);
  });

  it('frees the turn after a refused upload', async () => {
    const response = await put(sampleId, new TextEncoder().encode('not a zip'));
    expect(response.status).toBe(400);
    expect((await put(sampleId, encryptedSampleZip())).status).toBe(200);
  });
});

describe('database time limits', () => {
  const setting = async (db: { query: typeof pool.query }, name: string) => {
    const result = await db.query<Record<string, string>>(`SHOW ${name}`);
    return result.rows[0]![name];
  };

  it('apply inside a request’s transaction, and end with it', async () => {
    const inside = await inRequestTransaction(pool, async (client) => ({
      lock: await setting(client, 'lock_timeout'),
      statement: await setting(client, 'statement_timeout'),
      idle: await setting(client, 'idle_in_transaction_session_timeout'),
    }));
    expect(inside).toEqual({ lock: '30s', statement: '1min', idle: '1min' });
    expect(await setting(pool, 'statement_timeout')).toBe('0');
  });

  it('don’t apply to migrations, which may need longer', async () => {
    expect(await inTransaction(pool, (client) => setting(client, 'statement_timeout'))).toBe('0');
  });

  it('bound the wait for a connection', () => {
    const limited = createPool('postgres://localhost/none');
    expect(limited.options.connectionTimeoutMillis).toBeGreaterThan(0);
    return limited.end();
  });
});

describe('migrations', () => {
  /**
   * One SHA-256 per migration: what each one was when it was committed. A deployed
   * migration must never change, so never update a hash to make this pass, unless
   * that migration has not reached `main` yet. A new migration adds its hash here.
   */
  const MIGRATION_HASHES = [
    '38d558aceb6e10bdb0f6068c160ae33f8528320a885d1a7369cbc996834dab2e',
  ];

  /**
   * What a migration must not do, since it would lose users' data or break the
   * server still running. Dropping a constraint, index, default, or NOT NULL is fine.
   * If one ever truly has to, the project owner approves it, and it is made an
   * exception here by its number. See "Database migrations" in server/README.md.
   */
  const DESTRUCTIVE_SQL = /\bDROP\s+(?!CONSTRAINT\b|INDEX\b|DEFAULT\b|NOT\s+NULL\b)|\bTRUNCATE\b|\bDELETE\s+FROM\b|\bRENAME\b/i;

  async function schemaVersion(): Promise<number | undefined> {
    const result = await pool.query<{ version: number }>('SELECT version FROM schema_version');
    return result.rows[0]?.version;
  }

  async function dropAllTables() {
    await pool.query('DROP TABLE IF EXISTS schema_version, owners, campaigns, notes, maps, pins, images CASCADE');
  }

  it('are never edited once written', () => {
    const hashes = MIGRATIONS.map((sql) => createHash('sha256').update(sql).digest('hex'));
    expect(hashes).toEqual(MIGRATION_HASHES);
  });

  it('never destroy data', () => {
    expect(MIGRATIONS.filter((sql) => DESTRUCTIVE_SQL.test(sql))).toEqual([]);
  });

  it('build every table on an empty database', async () => {
    await dropAllTables();

    await migrate(pool);

    expect(await schemaVersion()).toBe(SCHEMA_VERSION);
    expect((await put(sampleId, encryptedSampleZip(), await newKey())).status).toBe(200);
  });

  it('keep what was stored at the first version, which can still be downloaded', async () => {
    // Plain SQL on purpose: the app's own code writes the newest tables, not the
    // first ones. So every later migration has to get along with these rows.
    await dropAllTables();
    await pool.query(MIGRATIONS[0]!);
    await pool.query('CREATE TABLE schema_version (version integer NOT NULL); INSERT INTO schema_version VALUES (1)');
    const token = newLoginToken();
    const [owner, campaign, note, map, pin, image] = Array.from({ length: 6 }, () => randomUUID());
    const at = '2026-01-02T03:04:05.678Z';
    await pool.query('INSERT INTO owners (id, key_hash, wrapped_data_key) VALUES ($1, $2, $3)', [
      owner,
      hashLoginToken(token),
      WRAPPED_DATA_KEY,
    ]);
    await pool.query(
      `INSERT INTO campaigns (owner_id, id, name, favorite_note_ids, recent_note_ids, size_bytes, updated_at)
       VALUES ($1, $2, $3, '{}', '{}', 100, $4)`,
      [owner, campaign, fakeEncrypt('Campaign'), at],
    );
    await pool.query(
      `INSERT INTO notes (owner_id, id, campaign_id, title, aliases, template, fields, body, created_at, updated_at)
       VALUES ($1, $2, $3, $4, '{}', 'npc', $5, $6, $7, $7)`,
      [owner, note, campaign, fakeEncrypt('Note'), { status: fakeEncrypt('"alive"') }, fakeEncrypt('Body'), at],
    );
    await pool.query(
      `INSERT INTO maps (owner_id, id, campaign_id, title, image_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $6)`,
      [owner, map, campaign, fakeEncrypt('Map'), image, at],
    );
    await pool.query(
      `INSERT INTO pins (owner_id, id, map_id, x, y, target_kind, target_id) VALUES ($1, $2, $3, 10, 20, 'note', $4)`,
      [owner, pin, map, note],
    );
    await pool.query(`INSERT INTO images (owner_id, id, campaign_id, mime, bytes) VALUES ($1, $2, $3, 'image/png', $4)`, [
      owner,
      image,
      campaign,
      Buffer.from([1, 2, 3]),
    ]);

    await migrate(pool);

    expect(await schemaVersion()).toBe(SCHEMA_VERSION);
    expect(await countRows()).toEqual({ campaigns: 1, notes: 1, maps: 1, pins: 1, images: 1 });
    const download = await requestWith(token, `/api/campaigns/${campaign}`);
    expect(download.status).toBe(200);
    const backup = backupFromZip(new Uint8Array(await download.arrayBuffer()));
    expect(backup.notes.map((stored) => stored.body)).toEqual([fakeEncrypt('Body')]);
    expect(backup.pins.map((stored) => stored.target)).toEqual([{ kind: 'note', id: note }]);
    expect(backup.images.map((stored) => [...stored.bytes])).toEqual([[1, 2, 3]]);
  });

  it('refuse a database that has had more migrations than this server knows', async () => {
    await put(sampleId, encryptedSampleZip());
    await pool.query('UPDATE schema_version SET version = $1', [SCHEMA_VERSION + 1]);

    await expect(migrate(pool)).rejects.toThrow(/schema version/);

    expect(await schemaVersion()).toBe(SCHEMA_VERSION + 1);
    expect(await countRows()).toMatchObject({ campaigns: 1 });
    await pool.query('UPDATE schema_version SET version = $1', [SCHEMA_VERSION]);
  });

  it('can run again without changing stored data', async () => {
    await put(sampleId, encryptedSampleZip());
    await migrate(pool);
    expect(await schemaVersion()).toBe(SCHEMA_VERSION);
    expect(await countRows()).toEqual({ campaigns: 1, notes: 14, maps: 3, pins: 9, images: 3 });
    expect((await request('/api/owners/me')).status).toBe(200);
  });
});
