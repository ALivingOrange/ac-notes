import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, beforeEach } from 'vitest';
import { createApp, type Limits } from '../src/app.js';
import { backupFromZip, backupToZip, type CampaignBackup } from '../src/backupFormat.js';
import { createPool } from '../src/db.js';
import type { ImageStore } from '../src/imageStore.js';
import { migrate } from '../src/migrate.js';

export const ORIGIN = 'http://app.test';

/**
 * The sample campaign (src/sample/seed.ts) as the app exports it to a file: 14 notes,
 * 3 maps, 9 pins, and 3 SVG images. Made by calling exportCampaign() in a client test.
 * Not encrypted, so the server refuses to store it; uploads use encryptedSampleZip().
 */
export function sampleCampaignZip(): Uint8Array {
  return new Uint8Array(readFileSync(new URL('./fixtures/sample-campaign.zip', import.meta.url)));
}

/**
 * `text` the way the app's encryption makes it look ("e1:" and base64), but
 * not really encrypted: the server only checks the shape, and it can't decrypt
 * anything anyway. That the app's real output passes the same check is tested
 * in the app (src/db/backup.test.ts).
 */
export function fakeEncrypt(text: string): string {
  // Real ciphertext also holds a 12-byte IV and a 16-byte tag, so it is never empty: zeros here.
  return `e1:${Buffer.concat([Buffer.alloc(28), Buffer.from(text)]).toString('base64')}`;
}

/** The backup with every value the app encrypts "encrypted" by fakeEncrypt. Field values are written as JSON first, as the app does. */
export function fakeEncryptBackup(backup: CampaignBackup): CampaignBackup {
  return {
    ...backup,
    campaign: { ...backup.campaign, name: fakeEncrypt(backup.campaign.name) },
    notes: backup.notes.map((note) => ({
      ...note,
      title: fakeEncrypt(note.title),
      aliases: note.aliases.map(fakeEncrypt),
      fields: Object.fromEntries(
        Object.entries(note.fields).map(([key, value]) => [key, fakeEncrypt(JSON.stringify(value))]),
      ),
      body: fakeEncrypt(note.body),
    })),
    maps: backup.maps.map((map) => ({ ...map, title: fakeEncrypt(map.title) })),
    pins: backup.pins.map((pin) => ({
      ...pin,
      target: pin.target.kind === 'url' ? { kind: 'url', url: fakeEncrypt(pin.target.url) } : pin.target,
      ...(pin.label === undefined ? {} : { label: fakeEncrypt(pin.label) }),
    })),
  };
}

/** The sample campaign as the app uploads it: with the text encrypted (by fakeEncrypt). */
export function encryptedSampleZip(): Uint8Array {
  return backupToZip(fakeEncryptBackup(backupFromZip(sampleCampaignZip())));
}

/** A zip's campaign.json, parsed, and its other files. */
export function unpack(zip: Uint8Array): { manifest: unknown; files: Record<string, Uint8Array> } {
  const { 'campaign.json': manifest, ...files } = unzipSync(zip);
  if (!manifest) throw new Error('no campaign.json');
  return { manifest: JSON.parse(strFromU8(manifest)), files };
}

function byId(a: { id: string }, b: { id: string }): number {
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * A small campaign that uses every optional property: an active session, a
 * map with a parent, a URL pin, a pin label, a pin that ignores scroll zoom,
 * and link fields, as the app uploads it: with the text encrypted (by
 * fakeEncrypt). Records are sorted by id, as in the app's backups and the
 * server's.
 */
export function makeBackup(): CampaignBackup {
  const backup = fakeEncryptBackup(unsortedBackup());
  return {
    ...backup,
    notes: backup.notes.sort(byId),
    maps: backup.maps.sort(byId),
    pins: backup.pins.sort(byId),
    images: backup.images.sort(byId),
  };
}

function unsortedBackup(): CampaignBackup {
  const campaignId = randomUUID();
  const session = randomUUID();
  const npc = randomUUID();
  const world = randomUUID();
  const city = randomUUID();
  const worldImage = randomUUID();
  const cityImage = randomUUID();
  return {
    exportedAt: '2026-10-13T18:04:00.000Z',
    campaign: {
      id: campaignId,
      name: 'Test "campaign", with {braces}',
      favoriteNoteIds: [npc],
      recentNoteIds: [npc, session],
      activeSessionId: session,
    },
    notes: [
      {
        id: session,
        campaignId,
        title: 'Session 1',
        aliases: [],
        template: 'session',
        fields: { date: '2026-10-01' },
        body: `Met [[id:${npc}|the author]] 🐉 in town.`,
        createdAt: 1_760_000_000_000,
        updatedAt: 1_760_000_000_123,
      },
      {
        id: npc,
        campaignId,
        title: 'Volo',
        aliases: ['Volothamp', 'a "quoted", {odd} alias', 'back\\slash', ''],
        template: 'npc',
        fields: { location: { kind: 'map', id: city }, status: 'alive' },
        body: '',
        createdAt: 1_760_000_000_001,
        updatedAt: 1_760_000_000_002,
      },
    ],
    maps: [
      {
        id: world,
        campaignId,
        title: 'World',
        imageBlobId: worldImage,
        createdAt: 1_760_000_000_003,
        updatedAt: 1_760_000_000_004,
      },
      {
        id: city,
        campaignId,
        title: 'City',
        imageBlobId: cityImage,
        primaryParentMapId: world,
        createdAt: 1_760_000_000_005,
        updatedAt: 1_760_000_000_006,
      },
    ],
    pins: [
      { id: randomUUID(), mapId: world, x: 40, y: 60, target: { kind: 'map', id: city }, label: 'The city' },
      { id: randomUUID(), mapId: city, x: 12.5, y: 99.99, target: { kind: 'note', id: npc }, ignoreScrollZoom: true },
      { id: randomUUID(), mapId: city, x: 0, y: 100, target: { kind: 'url', url: 'https://example.com/' } },
    ],
    images: [
      {
        id: worldImage,
        type: 'image/svg+xml',
        bytes: new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'),
      },
      { id: cityImage, type: 'image/png', bytes: new Uint8Array([137, 80, 78, 71, 0, 255]) },
    ],
  };
}

/**
 * Sets up the API against the test database: brings the tables up to date,
 * empties them before each test, and closes the connections at the end.
 */
export function useTestApp() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error(
      'Set TEST_DATABASE_URL to a Postgres database the tests may empty, e.g. ' +
        'postgres://postgres:postgres@localhost:55432/ac_notes_test (see server/README.md).',
    );
  }
  const pool = createPool(url);
  /** A fake clock, in milliseconds, for the key rate limit. */
  const clock = { now: 0 };

  /** An app on the test database; `limits` makes some of them small enough to test. */
  function makeApp(limits?: Partial<Limits>, imageStore?: ImageStore) {
    return createApp({ pool, imageStore, clientOrigins: [ORIGIN], limits, now: () => clock.now });
  }
  const app = makeApp();

  beforeAll(() => migrate(pool));
  beforeEach(async () => {
    // Every campaign and record belongs to an owner, so this empties every table.
    await pool.query('TRUNCATE owners CASCADE');
    // An hour later, so earlier tests' keys don't count towards the key rate limit.
    clock.now += 60 * 60 * 1000;
  });
  afterAll(() => pool.end());

  /**
   * Registers a new backup key, as the app does the first time it backs up,
   * and returns its login token, which is what requests carry.
   */
  async function newKey(target = app): Promise<string> {
    const loginToken = newLoginToken();
    const response = await registerKey(loginToken, target);
    if (response.status !== 201) throw new Error(`POST /api/owners answered ${response.status}`);
    return loginToken;
  }

  /** Sends a request with a login token. */
  function requestWith(token: string, path: string, init: RequestInit = {}, target = app) {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    return target.request(path, { ...init, headers });
  }

  return { app, pool, clock, makeApp, newKey, requestWith };
}

/** A random login token, as the app derives one from a new backup key. */
export function newLoginToken(): string {
  return randomBytes(32).toString('hex');
}

/** A data key as the app wraps one: encrypted bytes, here random. */
export const WRAPPED_DATA_KEY = `e1:${randomBytes(60).toString('base64')}`;

/** Asks the server to register a backup key, as the app does. */
export function registerKey(
  loginToken: unknown,
  target: { request: (path: string, init: RequestInit) => Response | Promise<Response> },
  wrappedDataKey: unknown = WRAPPED_DATA_KEY,
) {
  return target.request('/api/owners', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ loginToken, wrappedDataKey }),
  });
}
