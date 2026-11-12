// Paid accounts: a password reset without the recovery code gives them a new
// data key at once, while the backups made with the old key wait for their old
// code (two keys on one account). Against a real Postgres database
// (TEST_DATABASE_URL).

import { describe, expect, it } from 'vitest';
import { backupFromZip, backupToZip, type CampaignBackup } from '../src/backupFormat.js';
import { cleanUpAccounts } from '../src/cleanup.js';
import {
  encryptedSampleZip,
  fakeEncrypt,
  loginSecretOf,
  makeBackup,
  NEW_DATA_KEY,
  passwordSettings,
  RECOVERY_PROOF,
  RECOVERY_WRAPPED_DATA_KEY,
  useTestApp,
} from './helpers.js';

const { app, pool, sent, makeApp, requestWith, postJson, linkToken } = useTestApp();

type App = ReturnType<typeof makeApp>;

const sampleId = backupFromZip(encryptedSampleZip()).campaign.id;
const NEW_PASSWORD = 'a brand new password';

/** The second key, which the app makes after a reset without the code: new copies, and a new recovery code. */
const SECOND_KEY = {
  wrappedDataKey: fakeEncrypt('the second key, for the new password'),
  recoveryProof: loginSecretOf('the second recovery code'),
  recoveryWrappedDataKey: fakeEncrypt('the second key, for the second code'),
};
/** The old key, wrapped by the second one when the old code turns up. */
const OLD_KEY_WRAPPED = fakeEncrypt('the first key, wrapped by the second');

interface AccountAnswer {
  backupState: string;
  backupsDeleteAt: string | null;
  wrappedDataKey: string | null;
  keyGeneration: number;
  oldWrappedDataKey: string | null;
  oldBackupsDeleteAt: string | null;
  storageGranted: boolean;
  paid: boolean;
  paidUntil: string | null;
  campaignCount: number;
}

interface Summary {
  id: string;
  keyGeneration: number;
  lockedUntil: string | null;
}

async function errorOf(response: Response): Promise<string> {
  return ((await response.json()) as { error: string }).error;
}

async function me(token: string, target: App = app): Promise<AccountAnswer> {
  const response = await requestWith(token, '/api/accounts/me', {}, target);
  expect(response.status).toBe(200);
  return (await response.json()) as AccountAnswer;
}

async function list(token: string): Promise<Summary[]> {
  const response = await requestWith(token, '/api/campaigns');
  expect(response.status).toBe(200);
  return (await response.json()) as Summary[];
}

function put(token: string, backup: CampaignBackup | Uint8Array = encryptedSampleZip(), query = '', target = app) {
  const body = backup instanceof Uint8Array ? backup : backupToZip(backup);
  const id = backup instanceof Uint8Array ? sampleId : backup.campaign.id;
  const init = { method: 'PUT', body, headers: { 'Content-Type': 'application/zip' } };
  return requestWith(token, `/api/campaigns/${id}${query}`, init, target);
}

function remove(token: string, id = sampleId) {
  return requestWith(token, `/api/campaigns/${id}`, { method: 'DELETE' });
}

/** Signs up "volo" on `target`, confirms the email, and returns the session token. */
async function volo(target: App = app): Promise<string> {
  const form = { username: 'volo', email: 'volo@example.com', ...passwordSettings(), ...NEW_DATA_KEY };
  const response = await postJson('/api/accounts', form, undefined, 'POST', target);
  expect(response.status).toBe(201);
  const { token } = (await response.json()) as { token: string };
  const confirmed = await postJson(
    '/api/email-verifications',
    { token: linkToken('volo@example.com') },
    undefined,
    'POST',
    target,
  );
  expect(confirmed.status).toBe(204);
  return token;
}

function payFor(interval: string) {
  return pool.query(`UPDATE owners SET paid_until = now() + interval '${interval}' WHERE username = 'volo'`);
}

/** Resets the password without the code, and returns the new session token. */
async function resetWithoutCode(target: App = app): Promise<string> {
  await postJson('/api/password-resets', { email: 'volo@example.com' }, undefined, 'POST', target);
  const form = { token: linkToken('volo@example.com'), ...passwordSettings(NEW_PASSWORD), giveUpBackups: true };
  const response = await postJson('/api/password-resets/complete', form, undefined, 'POST', target);
  expect(response.status).toBe(200);
  return ((await response.json()) as { token: string }).token;
}

function newKey(token: string, key = SECOND_KEY, target: App = app) {
  return postJson(
    '/api/accounts/me/data-key',
    { loginSecret: loginSecretOf(NEW_PASSWORD), ...key },
    token,
    'POST',
    target,
  );
}

function cancel(token: string, keys: Record<string, string>, recoveryProof = RECOVERY_PROOF) {
  return postJson(
    '/api/accounts/me/recover',
    { loginSecret: loginSecretOf(NEW_PASSWORD), recoveryProof, ...keys },
    token,
  );
}

/**
 * Paid Volo with the sample campaign backed up, after a reset without the code and the new key the app then
 * makes. Returns the session token.
 */
async function paidVoloWithNewKey(): Promise<string> {
  const token = await volo();
  expect((await put(token)).status).toBe(200);
  await payFor('1 year');
  const reset = await resetWithoutCode();
  expect((await me(reset)).backupState).toBe('locked');
  expect((await newKey(reset)).status).toBe(204);
  return reset;
}

async function campaignIds(): Promise<string[]> {
  const result = await pool.query<{ id: string }>('SELECT id FROM campaigns ORDER BY id');
  return result.rows.map((row) => row.id);
}

describe('a paid account’s reset without the recovery code', () => {
  it('gives it a new key at once, while the old backups wait for the old code', async () => {
    const token = await paidVoloWithNewKey();

    const account = await me(token);
    expect(account).toMatchObject({
      backupState: 'ready',
      backupsDeleteAt: null,
      wrappedDataKey: SECOND_KEY.wrappedDataKey,
      keyGeneration: 2,
      oldWrappedDataKey: null,
      paid: true,
      campaignCount: 1,
    });
    const days = (Date.parse(account.oldBackupsDeleteAt ?? '') - Date.now()) / (24 * 60 * 60 * 1000);
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
    expect(await list(token)).toEqual([
      expect.objectContaining({ id: sampleId, keyGeneration: 1, lockedUntil: account.oldBackupsDeleteAt }),
    ]);
    // The old copies are the same as before, only kept apart.
    const stored = await pool.query('SELECT old_recovery_wrapped_data_key, recovery_wrapped_data_key FROM owners');
    expect(stored.rows).toEqual([
      {
        old_recovery_wrapped_data_key: RECOVERY_WRAPPED_DATA_KEY,
        recovery_wrapped_data_key: SECOND_KEY.recoveryWrappedDataKey,
      },
    ]);
  });

  it('is emailed with a note that a paid account can back up again', async () => {
    await paidVoloWithNewKey();
    const notice = sent.findLast((email) => email.subject === 'Your AC Notes online backups will be deleted');
    expect(notice?.text).toContain('As a paid account, you can back up online again right away');
  });

  it('refuses to replace or delete an old backup, or delete the account, until its date', async () => {
    const token = await paidVoloWithNewKey();
    const { oldBackupsDeleteAt } = await me(token);
    const lockedUntil = async (response: Response) => {
      expect(response.status).toBe(423);
      expect(await errorOf(response)).toContain(`locked until ${oldBackupsDeleteAt?.slice(0, 10)}`);
    };

    await lockedUntil(await put(token));
    await lockedUntil(await remove(token));
    await lockedUntil(
      await postJson('/api/accounts/me', { loginSecret: loginSecretOf(NEW_PASSWORD) }, token, 'DELETE'),
    );
    expect(await campaignIds()).toEqual([sampleId]);
    // Restoring isn't refused, but gives only what the old key opens.
    expect((await requestWith(token, `/api/campaigns/${sampleId}`)).status).toBe(200);
  });

  it('backs up other campaigns under the new key, and lists both kinds', async () => {
    const token = await paidVoloWithNewKey();
    const backup = makeBackup();

    expect((await put(token, backup)).status).toBe(200);

    const { oldBackupsDeleteAt } = await me(token);
    const summaries = await list(token);
    expect(summaries).toHaveLength(2);
    expect(summaries).toContainEqual(
      expect.objectContaining({ id: backup.campaign.id, keyGeneration: 2, lockedUntil: null }),
    );
    expect(summaries).toContainEqual(
      expect.objectContaining({ id: sampleId, keyGeneration: 1, lockedUntil: oldBackupsDeleteAt }),
    );
    expect(
      backupFromZip(
        new Uint8Array(await (await requestWith(token, `/api/campaigns/${backup.campaign.id}`)).arrayBuffer()),
      ),
    ).toEqual(backup);
    // And can delete those.
    expect((await remove(token, backup.campaign.id)).status).toBe(204);
  });

  it('refuses a backup the app made with a key that isn’t the newest', async () => {
    const token = await paidVoloWithNewKey();
    const backup = makeBackup();
    expect((await put(token, backup, '?keyGeneration=1')).status).toBe(409);
    expect((await put(token, backup, '?keyGeneration=two')).status).toBe(400);
    expect((await put(token, backup, '?keyGeneration=2')).status).toBe(200);
  });

  it('can’t make a third key: a second reset without a code locks the newest key, as for a free account', async () => {
    const token = await paidVoloWithNewKey();
    const backup = makeBackup();
    expect((await put(token, backup)).status).toBe(200);
    const { oldBackupsDeleteAt } = await me(token);

    const again = await resetWithoutCode();

    const account = await me(again);
    expect(account).toMatchObject({ backupState: 'locked', keyGeneration: 2, oldBackupsDeleteAt });
    expect((await newKey(again, { ...SECOND_KEY, recoveryProof: loginSecretOf('a third code') })).status).toBe(409);
    expect((await put(again, makeBackup())).status).toBe(423);
    // The newest code brings the newest key back; the old key still waits for its own.
    expect((await cancel(again, { wrappedDataKey: SECOND_KEY.wrappedDataKey }, SECOND_KEY.recoveryProof)).status).toBe(
      204,
    );
    expect(await me(again)).toMatchObject({ backupState: 'ready', oldBackupsDeleteAt });
    expect((await put(again, backup)).status).toBe(200);
  });

  it('with only old backups, leaves the newest key to be made again, and the old one waiting', async () => {
    const token = await paidVoloWithNewKey();
    const { oldBackupsDeleteAt } = await me(token);

    const again = await resetWithoutCode();

    expect(await me(again)).toMatchObject({ backupState: 'none', keyGeneration: 2, oldBackupsDeleteAt });
    const third = { ...SECOND_KEY, recoveryProof: loginSecretOf('a third code') };
    expect((await newKey(again, third)).status).toBe(204);
    expect(await me(again)).toMatchObject({ backupState: 'ready', keyGeneration: 2, oldBackupsDeleteAt });
  });
});

describe('the old recovery code', () => {
  it('opens only the old key, and says so', async () => {
    const token = await paidVoloWithNewKey();
    const ask = (recoveryProof: string) => postJson('/api/accounts/me/recovery-key', { recoveryProof }, token);

    expect(await (await ask(RECOVERY_PROOF)).json()).toEqual({
      recoveryWrappedDataKey: RECOVERY_WRAPPED_DATA_KEY,
      keyGeneration: 1,
      oldKey: true,
    });
    expect(await (await ask(SECOND_KEY.recoveryProof)).json()).toEqual({
      recoveryWrappedDataKey: SECOND_KEY.recoveryWrappedDataKey,
      keyGeneration: 2,
      oldKey: false,
    });
    expect((await ask(loginSecretOf('a guess'))).status).toBe(403);
  });

  it('isn’t the newest key’s on a reset link, so it can’t set a new password there', async () => {
    await paidVoloWithNewKey();
    await postJson('/api/password-resets', { email: 'volo@example.com' });
    const link = linkToken('volo@example.com');
    const asked = await postJson('/api/password-resets/recovery-key', { token: link, recoveryProof: RECOVERY_PROOF });
    expect(await asked.json()).toMatchObject({ oldKey: true });
    const form = {
      token: link,
      ...passwordSettings('yet another'),
      recoveryProof: RECOVERY_PROOF,
      wrappedDataKey: OLD_KEY_WRAPPED,
    };
    expect((await postJson('/api/password-resets/complete', form)).status).toBe(403);
  });

  it('cancels the deletion, keeping both keys, and each campaign keeps its own', async () => {
    const token = await paidVoloWithNewKey();
    const backup = makeBackup();
    expect((await put(token, backup)).status).toBe(200);
    const elsewhere = await (async () => {
      const response = await postJson('/api/sessions', { login: 'volo', loginSecret: loginSecretOf(NEW_PASSWORD) });
      return ((await response.json()) as { token: string }).token;
    })();

    expect((await cancel(token, { oldWrappedDataKey: OLD_KEY_WRAPPED })).status).toBe(204);

    expect(await me(token)).toMatchObject({
      backupState: 'ready',
      wrappedDataKey: SECOND_KEY.wrappedDataKey,
      keyGeneration: 2,
      oldWrappedDataKey: OLD_KEY_WRAPPED,
      oldBackupsDeleteAt: null,
    });
    expect((await requestWith(elsewhere, '/api/accounts/me')).status).toBe(401);
    const summaries = await list(token);
    expect(summaries).toContainEqual(expect.objectContaining({ id: sampleId, keyGeneration: 1, lockedUntil: null }));
    expect(summaries).toContainEqual(expect.objectContaining({ id: backup.campaign.id, keyGeneration: 2 }));
    // The old code is no longer needed, nor accepted.
    expect((await postJson('/api/accounts/me/recovery-key', { recoveryProof: RECOVERY_PROOF }, token)).status).toBe(
      403,
    );
    const stored = await pool.query('SELECT old_recovery_hash, old_recovery_wrapped_data_key FROM owners');
    expect(stored.rows).toEqual([{ old_recovery_hash: null, old_recovery_wrapped_data_key: null }]);
  });

  it('then lets an old campaign be backed up again, which moves it to the newest key, and the old key goes', async () => {
    const token = await paidVoloWithNewKey();
    expect((await cancel(token, { oldWrappedDataKey: OLD_KEY_WRAPPED })).status).toBe(204);

    expect((await put(token)).status).toBe(200);

    expect(await list(token)).toEqual([expect.objectContaining({ id: sampleId, keyGeneration: 2, lockedUntil: null })]);
    expect((await me(token)).oldWrappedDataKey).toBeNull();
  });

  it('then lets an old campaign be deleted, and the old key goes with the last one', async () => {
    const token = await paidVoloWithNewKey();
    expect((await cancel(token, { oldWrappedDataKey: OLD_KEY_WRAPPED })).status).toBe(204);
    expect((await remove(token)).status).toBe(204);
    expect((await me(token)).oldWrappedDataKey).toBeNull();
  });

  it('needs the old key wrapped by the newest, and the password', async () => {
    const token = await paidVoloWithNewKey();
    expect((await cancel(token, { wrappedDataKey: OLD_KEY_WRAPPED })).status).toBe(409);
    expect((await cancel(token, {})).status).toBe(400);
    const wrongPassword = {
      loginSecret: loginSecretOf('not it'),
      recoveryProof: RECOVERY_PROOF,
      oldWrappedDataKey: OLD_KEY_WRAPPED,
    };
    expect((await postJson('/api/accounts/me/recover', wrongPassword, token)).status).toBe(403);
    expect((await cancel(token, { oldWrappedDataKey: OLD_KEY_WRAPPED }, loginSecretOf('a guess'))).status).toBe(403);
    // The newest key's code cancels nothing: its backups aren't locked.
    expect((await cancel(token, { wrappedDataKey: OLD_KEY_WRAPPED }, SECOND_KEY.recoveryProof)).status).toBe(409);
    expect((await me(token)).oldBackupsDeleteAt).not.toBeNull();
  });

  it('can’t be used while the newest key is locked too, since the newest key has to wrap the old one', async () => {
    const token = await paidVoloWithNewKey();
    expect((await put(token, makeBackup())).status).toBe(200);
    const again = await resetWithoutCode();
    expect((await cancel(again, { oldWrappedDataKey: OLD_KEY_WRAPPED })).status).toBe(409);
    expect((await me(again)).oldBackupsDeleteAt).not.toBeNull();
  });
});

describe('when the old key’s date comes', () => {
  const oldDateHasPassed = () =>
    pool.query(
      "UPDATE owners SET old_backups_delete_at = now() - interval '1 second' WHERE old_backups_delete_at IS NOT NULL",
    );

  it('deletes only the old key’s campaigns and its recovery copy', async () => {
    const token = await paidVoloWithNewKey();
    const backup = makeBackup();
    expect((await put(token, backup)).status).toBe(200);
    await oldDateHasPassed();

    expect(await me(token)).toMatchObject({
      backupState: 'ready',
      keyGeneration: 2,
      wrappedDataKey: SECOND_KEY.wrappedDataKey,
      oldBackupsDeleteAt: null,
      campaignCount: 1,
    });
    expect(await campaignIds()).toEqual([backup.campaign.id]);
    const stored = await pool.query(
      'SELECT old_recovery_hash, old_recovery_wrapped_data_key, no_backups_since FROM owners',
    );
    expect(stored.rows).toEqual([
      { old_recovery_hash: null, old_recovery_wrapped_data_key: null, no_backups_since: null },
    ]);
    expect((await postJson('/api/accounts/me/recovery-key', { recoveryProof: RECOVERY_PROOF }, token)).status).toBe(
      403,
    );
    // Now the campaign can be backed up again, under the new key.
    expect((await put(token)).status).toBe(200);
  });

  it('starts the no-backups clock if nothing is left', async () => {
    const token = await paidVoloWithNewKey();
    await oldDateHasPassed();
    expect(await me(token)).toMatchObject({ backupState: 'ready', campaignCount: 0 });
    const stored = await pool.query<{ no_backups_since: Date | null }>('SELECT no_backups_since FROM owners');
    expect(stored.rows[0]?.no_backups_since).not.toBeNull();
  });

  it('and the newest key’s lock both, takes everything', async () => {
    const token = await paidVoloWithNewKey();
    expect((await put(token, makeBackup())).status).toBe(200);
    const again = await resetWithoutCode();
    await oldDateHasPassed();
    await pool.query("UPDATE owners SET backups_delete_at = now() - interval '1 second'");

    expect(await me(again)).toMatchObject({ backupState: 'none', oldBackupsDeleteAt: null, campaignCount: 0 });
    expect(await campaignIds()).toEqual([]);
  });

  it('of the newest key only, leaves the old key waiting', async () => {
    const token = await paidVoloWithNewKey();
    const backup = makeBackup();
    expect((await put(token, backup)).status).toBe(200);
    const again = await resetWithoutCode();
    const { oldBackupsDeleteAt } = await me(again);
    await pool.query("UPDATE owners SET backups_delete_at = now() - interval '1 second'");

    expect(await me(again)).toMatchObject({ backupState: 'none', oldBackupsDeleteAt, campaignCount: 1 });
    expect(await campaignIds()).toEqual([sampleId]);
  });
});

describe('paid accounts and free slots', () => {
  it('back up without a slot, and don’t take one', async () => {
    const full = makeApp({ freeSlots: 0 });
    const token = await volo(full);
    expect((await me(token, full)).storageGranted).toBe(false);
    expect((await put(token, encryptedSampleZip(), '', full)).status).toBe(403);

    await payFor('1 day');

    expect(await me(token, full)).toMatchObject({ storageGranted: true, paid: true });
    expect((await put(token, encryptedSampleZip(), '', full)).status).toBe(200);
    const slots = await pool.query('SELECT storage_granted_at FROM owners');
    expect(slots.rows).toEqual([{ storage_granted_at: null }]);
  });

  it('when paid ends during the wait, keep every backup, and wait for a slot like a free account', async () => {
    const full = makeApp({ freeSlots: 0 });
    const token = await volo(full);
    await payFor('1 year');
    expect((await put(token, encryptedSampleZip(), '', full)).status).toBe(200);
    const reset = await resetWithoutCode(full);
    expect((await newKey(reset, SECOND_KEY, full)).status).toBe(204);
    const backup = makeBackup();
    expect((await put(reset, backup, '', full)).status).toBe(200);

    await pool.query("UPDATE owners SET paid_until = now() - interval '1 second'");

    const account = await me(reset, full);
    expect(account).toMatchObject({ paid: false, storageGranted: false, keyGeneration: 2, campaignCount: 2 });
    expect(account.oldBackupsDeleteAt).not.toBeNull();
    expect((await put(reset, backup, '', full)).status).toBe(403);
    // The cleanup of free accounts leaves an old key's wait alone.
    await pool.query(
      "UPDATE owners SET last_used_at = now() - interval '1 year', unused_notice_at = now() - interval '40 days'",
    );
    const mailer = { send: async () => {} };
    await cleanUpAccounts({ pool, mailer, appUrl: 'http://app.test', emailsPerDay: 90, freeSlots: 0 });
    expect(await campaignIds()).toHaveLength(2);
  });

  it('of a free account, the reset locks as before, with no second key', async () => {
    const token = await volo();
    expect((await put(token)).status).toBe(200);
    const reset = await resetWithoutCode();
    expect((await newKey(reset)).status).toBe(409);
    expect(await me(reset)).toMatchObject({
      backupState: 'locked',
      keyGeneration: 1,
      oldBackupsDeleteAt: null,
      paid: false,
    });
    expect((await me(reset)).wrappedDataKey).toBeNull();
  });
});
