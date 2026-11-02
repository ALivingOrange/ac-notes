import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, beforeEach } from 'vitest';
import { createApp, type Limits } from '../src/app.js';
import type { CampaignBackup } from '../src/backupFormat.js';
import { createPool } from '../src/db.js';
import type { Email, Mailer } from '../src/mailer.js';
import { migrate } from '../src/migrate.js';

export const ORIGIN = 'http://app.test';

/** A password the tests' accounts use. */
export const PASSWORD = 'correct horse battery';

/**
 * The sample campaign (src/sample/seed.ts) as the app exports it: 14 notes, 3 maps,
 * 9 pins, and 3 SVG images. Made by calling exportCampaign() in a client test.
 */
export function sampleCampaignZip(): Uint8Array {
  return new Uint8Array(readFileSync(new URL('./fixtures/sample-campaign.zip', import.meta.url)));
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
 * map with a parent, a URL pin, a pin label, a pin that ignores scroll zoom, link fields, and text that needs
 * escaping in Postgres arrays. Records are sorted by id, as in the app's
 * backups and the server's.
 */
export function makeBackup(): CampaignBackup {
  const backup = unsortedBackup();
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
  /** A fake clock, in milliseconds, for the rate limits. */
  const clock = { now: 0 };
  /** Every email the app sent, oldest first. */
  const sent: Email[] = [];
  const mailer: Mailer = {
    async send(email) {
      sent.push(email);
    },
  };

  /** An app on the test database; `limits` makes some of them small enough to test. */
  function makeApp(limits?: Partial<Limits>, options: { mailer?: Mailer } = {}) {
    return createApp({
      pool,
      clientOrigins: [ORIGIN],
      mailer: options.mailer ?? mailer,
      appUrl: ORIGIN,
      limits,
      now: () => clock.now,
    });
  }
  const app = makeApp();

  beforeAll(() => migrate(pool));
  beforeEach(async () => {
    // Every campaign, record, session, and token belongs to an owner, so this empties every table.
    await pool.query('TRUNCATE owners CASCADE');
    sent.length = 0;
    // A day later, so earlier tests' accounts and emails don't count towards the rate limits.
    clock.now += 24 * 60 * 60 * 1000;
  });
  afterAll(() => pool.end());

  /** The token in the link of the last email sent to `to`. */
  function linkToken(to: string): string {
    const email = sent.findLast((each) => each.to === to);
    const token = email && /#\/[a-z-]+\/([A-Za-z0-9_-]+)/.exec(email.text)?.[1];
    if (!token) throw new Error(`no link was emailed to ${to}`);
    return token;
  }

  let accountCount = 0;

  /**
   * Signs up a new account and returns its session token. Its email is
   * confirmed (through the emailed link) unless `verified` is false.
   */
  async function newAccount({ verified = true, target = app } = {}): Promise<string> {
    accountCount++;
    const email = `dm${accountCount}@example.com`;
    const response = await target.request('/api/accounts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: `dm${accountCount}`, email, password: PASSWORD }),
    });
    if (response.status !== 201) throw new Error(`POST /api/accounts answered ${response.status}`);
    const { token } = (await response.json()) as { token: string };
    if (verified) {
      const confirmed = await postJson('/api/email-verifications', { token: linkToken(email) });
      if (confirmed.status !== 204) throw new Error(`POST /api/email-verifications answered ${confirmed.status}`);
    }
    return token;
  }

  /** Sends a request with a session token. */
  function requestWith(token: string, path: string, init: RequestInit = {}, target = app) {
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    return target.request(path, { ...init, headers });
  }

  /** Sends `body` as JSON, with a session token if given. */
  function postJson(path: string, body: unknown, token?: string, method = 'POST', target = app) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token !== undefined) headers.Authorization = `Bearer ${token}`;
    return target.request(path, { method, headers, body: JSON.stringify(body) });
  }

  return { app, pool, clock, sent, makeApp, newAccount, requestWith, postJson, linkToken };
}
