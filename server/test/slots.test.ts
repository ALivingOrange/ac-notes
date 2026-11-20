// Free slots of online storage, the caps on what Postgres holds, the daily
// email cap, and the numbers for `npm run stats`, against a real Postgres
// database (TEST_DATABASE_URL).

import { describe, expect, it } from 'vitest';
import { CLEANUP_PERIODS, DEFAULT_LIMITS } from '../src/app.js';
import { backupFromZip, backupToZip, storedBytes, type CampaignBackup } from '../src/backupFormat.js';
import { getServerStats, grantFreeSlots } from '../src/db.js';
import { createMemoryStore } from '../src/imageStore.js';
import {
  encryptedSampleZip,
  loginSecretOf,
  makeBackup,
  NEW_DATA_KEY,
  ORIGIN,
  passwordSettings,
  useTestApp,
} from './helpers.js';

const { pool, clock, sent, makeApp, newAccount, requestWith, postJson, linkToken } = useTestApp();

type App = ReturnType<typeof makeApp>;

const WAITING =
  'Free online backup is full right now, but your account is queued in case a slot opens. ' +
  'You can still export your campaign to a file.';

const sampleId = backupFromZip(encryptedSampleZip()).campaign.id;

function signUp(name: string, target: App) {
  const form = { username: name, email: `${name}@example.com`, ...passwordSettings(), ...NEW_DATA_KEY };
  return postJson('/api/accounts', form, undefined, 'POST', target);
}

/** Signs up `name` without confirming the email, and returns the session token. */
async function unconfirmed(name: string, target: App): Promise<string> {
  const response = await signUp(name, target);
  expect(response.status).toBe(201);
  return ((await response.json()) as { token: string }).token;
}

function confirm(name: string, target: App) {
  return postJson('/api/email-verifications', { token: linkToken(`${name}@example.com`) }, undefined, 'POST', target);
}

/** Signs up `name` and confirms the email, and returns the session token. */
async function confirmed(name: string, target: App): Promise<string> {
  const token = await unconfirmed(name, target);
  expect((await confirm(name, target)).status).toBe(204);
  return token;
}

async function granted(token: string, target: App): Promise<boolean> {
  const response = await requestWith(token, '/api/accounts/me', {}, target);
  expect(response.status).toBe(200);
  return ((await response.json()) as { storageGranted: boolean }).storageGranted;
}

/** Usernames of the accounts with a slot, read straight from the table (so no request gives one meanwhile). */
async function holders(): Promise<string[]> {
  const result = await pool.query<{ username: string }>(
    'SELECT username FROM owners WHERE storage_granted_at IS NOT NULL ORDER BY username',
  );
  return result.rows.map((row) => row.username);
}

function put(token: string, backup: CampaignBackup | Uint8Array, target: App) {
  const zip = backup instanceof Uint8Array ? backup : backupToZip(backup);
  const id = backup instanceof Uint8Array ? sampleId : backup.campaign.id;
  const init = { method: 'PUT', body: zip, headers: { 'Content-Type': 'application/zip' } };
  return requestWith(token, `/api/campaigns/${id}`, init, target);
}

async function errorOf(response: Response): Promise<string> {
  return ((await response.json()) as { error: string }).error;
}

describe('free slots', () => {
  it('go to confirmed accounts until they run out; the next account waits', async () => {
    const target = makeApp({ freeSlots: 2 });
    const first = await confirmed('first', target);
    const signedUp = await unconfirmed('second', target);
    expect(await granted(signedUp, target)).toBe(false); // not before the email is confirmed
    expect((await confirm('second', target)).status).toBe(204);
    const third = await confirmed('third', target);

    expect(await granted(first, target)).toBe(true);
    expect(await granted(signedUp, target)).toBe(true);
    expect(await granted(third, target)).toBe(false);
    expect(await holders()).toEqual(['first', 'second']);
  });

  it('give the last slot to exactly one of two accounts confirmed at once', async () => {
    const target = makeApp({ freeSlots: 2 });
    await confirmed('first', target);
    await unconfirmed('second', target);
    await unconfirmed('third', target);
    const answers = await Promise.all([confirm('second', target), confirm('third', target)]);
    expect(answers.map((answer) => answer.status)).toEqual([204, 204]);
    expect(await holders()).toHaveLength(2);
    expect(await holders()).toContain('first');
  });

  it('don’t let a waiting account back up, but it can still list, restore, and delete', async () => {
    const target = makeApp({ freeSlots: 1 });
    await confirmed('first', target);
    const waiting = await confirmed('second', target);

    const refused = await put(waiting, encryptedSampleZip(), target);
    expect(refused.status).toBe(403);
    expect(await errorOf(refused)).toBe(WAITING);
    expect((await requestWith(waiting, '/api/campaigns', {}, target)).status).toBe(200);
    expect((await requestWith(waiting, `/api/campaigns/${sampleId}`, {}, target)).status).toBe(404);
    expect((await requestWith(waiting, `/api/campaigns/${sampleId}`, { method: 'DELETE' }, target)).status).toBe(404);
  });

  it('pass to the account confirmed longest ago when an account is deleted', async () => {
    const target = makeApp({ freeSlots: 1 });
    const holder = await confirmed('holder', target);
    await unconfirmed('early', target); // signed up first, but confirmed last
    const late = await confirmed('late', target);
    expect((await confirm('early', target)).status).toBe(204);
    await unconfirmed('never', target);
    expect(await holders()).toEqual(['holder']);

    const deleted = await postJson('/api/accounts/me', { loginSecret: loginSecretOf() }, holder, 'DELETE', target);
    expect(deleted.status).toBe(204);
    // Given by the deletion itself, not by a later request.
    expect(await holders()).toEqual(['late']);
    expect((await put(late, encryptedSampleZip(), target)).status).toBe(200);
  });

  it('go to the waiting accounts when FREE_SLOTS is raised and the server restarts', async () => {
    const before = makeApp({ freeSlots: 1 });
    await confirmed('first', before);
    await confirmed('second', before);
    await confirmed('third', before);
    expect(await holders()).toEqual(['first']);

    // What the server does on start (index.ts).
    expect(await grantFreeSlots(pool, 2)).toBe(1);
    expect(await holders()).toEqual(['first', 'second']);
    expect(await grantFreeSlots(pool, 2)).toBe(0);
  });

  it('are kept when FREE_SLOTS is lowered', async () => {
    const before = makeApp({ freeSlots: 2 });
    const first = await confirmed('first', before);
    await confirmed('second', before);
    const after = makeApp({ freeSlots: 1 });
    expect(await granted(first, after)).toBe(true);
    expect(await holders()).toEqual(['first', 'second']);
    expect((await put(first, encryptedSampleZip(), after)).status).toBe(200);
  });

  it('are kept by locked accounts and accounts that need a new key', async () => {
    const target = makeApp({ freeSlots: 2 });
    const locked = await confirmed('locked', target);
    expect((await put(locked, encryptedSampleZip(), target)).status).toBe(200);
    await confirmed('nokey', target);
    for (const name of ['locked', 'nokey']) {
      await postJson('/api/password-resets', { email: `${name}@example.com` }, undefined, 'POST', target);
      const form = {
        token: linkToken(`${name}@example.com`),
        ...passwordSettings('a new password'),
        giveUpBackups: true,
      };
      const reset = await postJson('/api/password-resets/complete', form, undefined, 'POST', target);
      expect(reset.status).toBe(200);
      expect(await reset.json()).toMatchObject({ account: { storageGranted: true } });
    }
    expect(await holders()).toEqual(['locked', 'nokey']);
  });
});

describe('the public status', () => {
  it('says how many slots are left, never fewer than none, and the quota', async () => {
    const target = makeApp({ freeSlots: 3 });
    const status = async (app: App) => (await app.request('/api/status')).json();
    expect(await status(target)).toEqual({ slotsLeft: 3, quotaBytes: DEFAULT_LIMITS.ownerQuotaBytes });

    await confirmed('first', target);
    await unconfirmed('second', target); // waits for nothing yet, so takes no slot
    expect(await status(target)).toEqual({ slotsLeft: 2, quotaBytes: DEFAULT_LIMITS.ownerQuotaBytes });

    await confirmed('third', target);
    await confirmed('fourth', target);
    expect(await status(makeApp({ freeSlots: 1, ownerQuotaBytes: 5 }))).toEqual({ slotsLeft: 0, quotaBytes: 5 });
  });

  it('needs no session, and answers the app’s origin', async () => {
    const response = await makeApp().request('/api/status', { headers: { Origin: ORIGIN } });
    expect(response.status).toBe(200);
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
  });
});

describe('caps on what Postgres holds', () => {
  const sample = backupFromZip(encryptedSampleZip());
  /** The bytes of a backup's records: everything but its images. */
  const recordsOf = (backup: CampaignBackup) =>
    storedBytes(backup) - backup.images.reduce((total, image) => total + image.bytes.byteLength, 0);

  /** A small backup with a 1 MB image, so its images outweigh its records. */
  function withBigImage(): CampaignBackup {
    const backup = makeBackup();
    backup.images[0]!.bytes = new Uint8Array(1024 * 1024);
    return backup;
  }

  it('keep each account’s records under their quota, whatever the images weigh', async () => {
    const big = withBigImage();
    const target = makeApp({ ownerRecordsQuotaBytes: recordsOf(sample) + recordsOf(big) - 1 });
    const token = await newAccount({ target });
    expect((await put(token, encryptedSampleZip(), target)).status).toBe(200);

    const refused = await put(token, big, target);
    expect(refused.status).toBe(413);
    expect(await errorOf(refused)).toMatch(
      /^Your online backups have too much text \(.+, not counting map images\)\. Delete some backups or notes/,
    );

    // The images don't count: a 1 MB image fits under a quota just big enough for the records.
    const alone = makeApp({ ownerRecordsQuotaBytes: recordsOf(big) });
    expect((await put(await newAccount({ target: alone }), big, alone)).status).toBe(200);
  });

  it('keep the whole server’s Postgres bytes under their cap, not counting images in the store', async () => {
    const big = withBigImage();
    const { store } = createMemoryStore();
    const cap = recordsOf(sample) + recordsOf(big);
    const withStore = makeApp({ recordsQuotaBytes: cap }, store);
    const withoutStore = makeApp({ recordsQuotaBytes: cap });
    const first = await newAccount({ target: withStore });
    expect((await put(first, encryptedSampleZip(), withStore)).status).toBe(200);

    // Without a store, the image would go to Postgres, past the cap.
    const second = await newAccount({ target: withoutStore });
    const refused = await put(second, big, withoutStore);
    expect(refused.status).toBe(507);
    expect(await errorOf(refused)).toContain('The backup server is full right now.');
    expect((await put(second, big, withStore)).status).toBe(200);

    // Now full: any more records are refused.
    const third = await newAccount({ target: withStore });
    expect((await put(third, makeBackup(), withStore)).status).toBe(507);
  });
});

describe('the daily email cap', () => {
  it('holds across a restart', async () => {
    const before = makeApp({ emailsPerDay: 2 });
    expect(await (await signUp('one', before)).json()).toMatchObject({ emailSent: true });
    expect(await (await signUp('two', before)).json()).toMatchObject({ emailSent: true });

    // A new app on the same database, as after Render restarts the server.
    const after = makeApp({ emailsPerDay: 2 });
    const refused = await signUp('three', after);
    expect(refused.status).toBe(201); // the account is made all the same
    expect(await refused.json()).toMatchObject({ emailSent: false });
    expect(sent.map((email) => email.to)).toEqual(['one@example.com', 'two@example.com']);

    clock.now += 24 * 60 * 60 * 1000 + 1;
    expect(await (await signUp('four', after)).json()).toMatchObject({ emailSent: true });
  });

  it('counts password reset emails too', async () => {
    const target = makeApp({ emailsPerDay: 2 });
    await signUp('one', target);
    await postJson('/api/password-resets', { email: 'one@example.com' }, undefined, 'POST', target);
    expect(sent).toHaveLength(2);
    expect(await (await signUp('two', target)).json()).toMatchObject({ emailSent: false });
  });
});

describe('the numbers for npm run stats', () => {
  it('count accounts, slots, storage, and emails, and name nobody', async () => {
    const target = makeApp({ freeSlots: 2 });
    const { store } = createMemoryStore();
    const withStore = makeApp({ freeSlots: 2 }, store);
    const first = await confirmed('first', target);
    const second = await confirmed('second', target);
    await confirmed('third', target); // waits
    await unconfirmed('fourth', target);

    const big = makeBackup();
    big.images[0]!.bytes = new Uint8Array(5000);
    expect((await put(first, encryptedSampleZip(), target)).status).toBe(200);
    expect((await put(second, big, withStore)).status).toBe(200);
    await pool.query("UPDATE owners SET last_used_at = '2026-03-04T05:06:07Z' WHERE username = 'second'");
    await pool.query("UPDATE owners SET last_used_at = '2025-01-01T00:00:00Z' WHERE username = 'third'"); // no slot

    const stats = await getServerStats(pool, CLEANUP_PERIODS, new Date(clock.now));
    const bigImages = big.images.reduce((total, image) => total + image.bytes.byteLength, 0);
    expect(stats).toEqual({
      accounts: 4,
      confirmedAccounts: 3,
      slotsUsed: 2,
      waitingAccounts: 1,
      lockedAccounts: 0,
      paidAccounts: 0,
      noticeDueAccounts: 1, // "second", last used over 6 months ago
      noticedAccounts: 0,
      deletionDueAccounts: 0,
      campaigns: 2,
      postgresBytes: storedBytes(backupFromZip(encryptedSampleZip())) + storedBytes(big) - bigImages,
      imageStoreBytes: bigImages,
      emailsLastDay: 4,
      oldestLastUsedAt: new Date('2026-03-04T05:06:07Z'),
    });
    expect(JSON.stringify(stats)).not.toContain('example.com');
  });
});
