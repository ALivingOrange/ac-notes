// Signing up, logging in, and the emailed links, against a real Postgres database (TEST_DATABASE_URL).

import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_LIMITS } from '../src/app.js';
import { backupFromZip, backupToZip } from '../src/backupFormat.js';
import { hashToken } from '../src/tokens.js';
import {
  encryptedSampleZip,
  fakeEncrypt,
  loginSecretOf,
  makeBackup,
  NEW_DATA_KEY,
  ORIGIN,
  PASSWORD,
  passwordSettings,
  RECOVERY_PROOF,
  RECOVERY_WRAPPED_DATA_KEY,
  useTestApp,
  WRAPPED_DATA_KEY,
} from './helpers.js';

const { app, pool, clock, sent, makeApp, newAccount, requestWith, postJson, linkToken } = useTestApp();

const sampleId = backupFromZip(encryptedSampleZip()).campaign.id;
const NEW_WRAPPED_KEY = fakeEncrypt('wrapped again for the new password');

function signUp(username: string, email: string, target = app) {
  const form = { username, email, ...passwordSettings(), ...NEW_DATA_KEY };
  return postJson('/api/accounts', form, undefined, 'POST', target);
}

function logIn(login: string, password = PASSWORD) {
  return postJson('/api/sessions', { login, loginSecret: loginSecretOf(password) });
}

function put(token: string, target = app) {
  const init = { method: 'PUT', body: encryptedSampleZip(), headers: { 'Content-Type': 'application/zip' } };
  return requestWith(token, `/api/campaigns/${sampleId}`, init, target);
}

async function errorOf(response: Response): Promise<string> {
  const body = (await response.json()) as { error: string };
  return body.error;
}

async function tokenOf(response: Response): Promise<string> {
  const body = (await response.json()) as { token: string };
  return body.token;
}

/** Signs up "volo" and returns the session token, without confirming the email. */
async function signUpVolo(): Promise<string> {
  const response = await signUp('Volo', 'Volo@Example.com');
  expect(response.status).toBe(201);
  return tokenOf(response);
}

/** Signs up "volo" with a confirmed email, and returns the session token. */
async function verifiedVolo(): Promise<string> {
  const token = await signUpVolo();
  await postJson('/api/email-verifications', { token: linkToken('Volo@Example.com') });
  return token;
}

interface AccountAnswer {
  backupState: string;
  backupsDeleteAt: string | null;
  wrappedDataKey: string | null;
  campaignCount: number;
}

async function me(token: string): Promise<AccountAnswer> {
  const response = await requestWith(token, '/api/accounts/me');
  expect(response.status).toBe(200);
  return (await response.json()) as AccountAnswer;
}

function forgot(email: string) {
  return postJson('/api/password-resets', { email });
}

/** The link's token, after asking for one. */
async function resetLink(): Promise<string> {
  await forgot('volo@example.com');
  return linkToken('Volo@Example.com');
}

function resetWithCode(token: string, password = 'a brand new password', recoveryProof = RECOVERY_PROOF) {
  return postJson('/api/password-resets/complete', {
    token,
    ...passwordSettings(password),
    recoveryProof,
    wrappedDataKey: NEW_WRAPPED_KEY,
  });
}

function resetWithoutCode(token: string, password = 'a brand new password', target = app) {
  const form = { token, ...passwordSettings(password), giveUpBackups: true };
  return postJson('/api/password-resets/complete', form, undefined, 'POST', target);
}

/** Volo, with a backup, after a reset without the code. Returns the new session token. */
async function lockedVolo(): Promise<string> {
  const token = await verifiedVolo();
  expect((await put(token)).status).toBe(200);
  const response = await resetWithoutCode(await resetLink());
  expect(response.status).toBe(200);
  return tokenOf(response);
}

function cancelDeletion(token: string, recoveryProof = RECOVERY_PROOF, password = 'a brand new password') {
  return postJson(
    '/api/accounts/me/recover',
    { loginSecret: loginSecretOf(password), recoveryProof, wrappedDataKey: NEW_WRAPPED_KEY },
    token,
  );
}

async function campaignCount(): Promise<number> {
  const result = await pool.query<{ count: number }>('SELECT count(*)::int AS count FROM campaigns');
  return result.rows[0]?.count ?? 0;
}

describe('signing up', () => {
  it('makes an account, logs it in, and emails a confirmation link', async () => {
    const response = await signUp(' Volo ', ' volo@example.com ');
    expect(response.status).toBe(201);
    const body = (await response.json()) as { token: string; account: unknown; emailSent: boolean };
    expect(body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body.emailSent).toBe(true);
    expect(body.account).toEqual({
      username: 'Volo',
      email: 'volo@example.com',
      emailVerified: false,
      createdAt: expect.any(String),
      usedBytes: 0,
      quotaBytes: DEFAULT_LIMITS.ownerQuotaBytes,
      usedRecordBytes: 0,
      recordsQuotaBytes: DEFAULT_LIMITS.ownerRecordsQuotaBytes,
      campaignCount: 0,
      wrappedDataKey: WRAPPED_DATA_KEY,
      backupState: 'ready',
      backupsDeleteAt: null,
      // Until the email is confirmed.
      storageGranted: false,
      accountDeleteAt: expect.any(String),
      keyGeneration: 1,
      oldWrappedDataKey: null,
      oldBackupsDeleteAt: null,
      paid: false,
      paidUntil: null,
    });
    const account = body.account as { createdAt: string; accountDeleteAt: string };
    // With no backups, a free account is deleted 30 days after sign-up.
    expect(Date.parse(account.accountDeleteAt) - Date.parse(account.createdAt)).toBe(30 * 24 * 60 * 60 * 1000);
    expect((await requestWith(body.token, '/api/accounts/me')).status).toBe(200);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'volo@example.com', subject: 'Confirm your email for AC Notes' });
    expect(sent[0]?.text).toContain(`${ORIGIN}/#/verify-email/`);
    expect(sent[0]?.text).toContain('Hi Volo,');
  });

  it('stores only hashes of what proves who you are', async () => {
    const token = await signUpVolo();
    const owners = await pool.query<{ login_hash: Buffer; recovery_hash: Buffer }>('SELECT * FROM owners');
    const sha256 = (text: string) => createHash('sha256').update(text).digest();
    expect(owners.rows[0]?.login_hash.equals(sha256(loginSecretOf()))).toBe(true);
    expect(owners.rows[0]?.recovery_hash.equals(sha256(RECOVERY_PROOF))).toBe(true);
    expect(JSON.stringify(owners.rows)).not.toContain(loginSecretOf());
    expect(JSON.stringify(owners.rows)).not.toContain(RECOVERY_PROOF);

    const sessions = await pool.query<{ token_hash: Buffer }>('SELECT token_hash FROM sessions');
    expect(sessions.rows).toHaveLength(1);
    expect(sessions.rows[0]?.token_hash.equals(hashToken(token))).toBe(true);
  });

  it('checks the username and email', async () => {
    const cases: [string, string, string][] = [
      ['vo', 'v@example.com', 'Use at least 3 characters for your username.'],
      ['v'.repeat(31), 'v@example.com', 'Use at most 30 characters for your username.'],
      ['volo the bard', 'v@example.com', 'Use only letters, digits, _ and - in your username.'],
      ['volo@home', 'v@example.com', 'Use only letters, digits, _ and - in your username.'],
      ['volo', 'volo', 'That doesn’t look like an email address.'],
      ['volo', 'volo@', 'That doesn’t look like an email address.'],
      ['volo', 'a@b@c', 'That doesn’t look like an email address.'],
      ['', 'v@example.com', 'Enter your username.'],
    ];
    for (const [username, email, message] of cases) {
      const response = await signUp(username, email);
      expect(response.status, username).toBe(400);
      expect(await errorOf(response)).toBe(message);
    }
    const notJson = await app.request('/api/accounts', { method: 'POST', body: 'hello' });
    expect(notJson.status).toBe(400);
    expect(sent).toHaveLength(0);
  });

  it('refuses anything that isn’t what the app derives or encrypts, and stores nothing', async () => {
    const good = { username: 'volo', email: 'v@example.com', ...passwordSettings(), ...NEW_DATA_KEY };
    const bad: Record<string, unknown>[] = [
      { loginSecret: undefined },
      { loginSecret: PASSWORD }, // a password, which an out-of-date or broken app might send
      { loginSecret: loginSecretOf().toUpperCase() },
      { kdfSalt: undefined },
      { kdfSalt: 'short' },
      { kdfIterations: undefined },
      { kdfIterations: 1000 },
      { kdfIterations: 10_000_001 },
      { kdfIterations: '600000' },
      { wrappedDataKey: undefined },
      { wrappedDataKey: 'not encrypted' },
      { wrappedDataKey: 'e1:' },
      { recoveryProof: undefined },
      { recoveryProof: '7KQ2-M9XD-A1B2-C3D4-E5F6-G7H8-J9K0-MNPQ' }, // a recovery code itself
      { recoveryWrappedDataKey: null },
    ];
    for (const change of bad) {
      const response = await postJson('/api/accounts', { ...good, ...change });
      expect(response.status, JSON.stringify(change)).toBe(400);
    }
    const owners = await pool.query('SELECT count(*)::int AS count FROM owners');
    expect(owners.rows[0]).toEqual({ count: 0 });
  });

  it('refuses a username or email that is taken, ignoring case', async () => {
    await signUpVolo();
    const sameName = await signUp('VOLO', 'other@example.com');
    expect(sameName.status).toBe(409);
    expect(await errorOf(sameName)).toBe('That username is taken. Try another one.');

    const sameEmail = await signUp('Elminster', 'volo@EXAMPLE.com');
    expect(sameEmail.status).toBe(409);
    expect(await errorOf(sameEmail)).toContain('An account already uses this email.');
  });

  it('makes at most signupsPerHour accounts an hour, for everyone together', async () => {
    const limited = makeApp({ signupsPerHour: 2 });
    expect((await signUp('one', 'one@example.com', limited)).status).toBe(201);
    expect((await signUp('two', 'two@example.com', limited)).status).toBe(201);
    const refused = await signUp('three', 'three@example.com', limited);
    expect(refused.status).toBe(429);
    expect(await errorOf(refused)).toContain('Try again later');

    clock.now += 60 * 60 * 1000 + 1;
    expect((await signUp('three', 'three@example.com', limited)).status).toBe(201);
  });

  it('still makes the account when the email can’t be sent', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = makeApp(undefined, undefined, { send: () => Promise.reject(new Error('the relay is down')) });
    const response = await signUp('Volo', 'volo@example.com', broken);
    expect(response.status).toBe(201);
    expect(await response.clone().json()).toMatchObject({ emailSent: false });

    const token = await tokenOf(response);
    const resend = await requestWith(token, '/api/accounts/me/verification', { method: 'POST' }, broken);
    expect(resend.status).toBe(429);
    expect(await errorOf(resend)).toBe('The email couldn’t be sent. Try again later.');
    consoleError.mockRestore();
  });
});

describe('confirming the email', () => {
  it('is needed before backing up, but not to log in or list backups', async () => {
    const token = await signUpVolo();
    expect((await requestWith(token, '/api/campaigns')).status).toBe(200);
    const refused = await put(token);
    expect(refused.status).toBe(403);
    expect(await errorOf(refused)).toContain('Confirm your email first');

    expect((await postJson('/api/email-verifications', { token: linkToken('Volo@Example.com') })).status).toBe(204);

    expect((await put(token)).status).toBe(200);
    const account = (await (await requestWith(token, '/api/accounts/me')).json()) as { emailVerified: boolean };
    expect(account.emailVerified).toBe(true);
  });

  it('works once per link, and not after it expires', async () => {
    await signUpVolo();
    const link = linkToken('Volo@Example.com');
    expect((await postJson('/api/email-verifications', { token: link })).status).toBe(204);
    const reused = await postJson('/api/email-verifications', { token: link });
    expect(reused.status).toBe(400);
    expect(await errorOf(reused)).toBe('This link has expired or was already used. Ask for a new one.');

    const token = await newAccount({ verified: false });
    await pool.query("UPDATE email_tokens SET expires_at = now() - interval '1 second'");
    const expired = await postJson('/api/email-verifications', { token: linkToken(sent.at(-1)?.to ?? '') });
    expect(expired.status).toBe(400);
    expect((await put(token)).status).toBe(403);

    expect((await postJson('/api/email-verifications', { token: 'not-a-token' })).status).toBe(400);
  });

  it('can be sent again, a few times an hour', async () => {
    const token = await signUpVolo();
    const resend = () => requestWith(token, '/api/accounts/me/verification', { method: 'POST' });
    // The sign-up email was the first of five.
    for (let index = 0; index < 4; index++) expect((await resend()).status).toBe(204);
    expect(sent).toHaveLength(5);
    expect((await resend()).status).toBe(429);

    // Every link sent still works (the first one opened confirms the email).
    expect((await postJson('/api/email-verifications', { token: linkToken('Volo@Example.com') })).status).toBe(204);
    const again = await resend();
    expect(again.status).toBe(400);
    expect(await errorOf(again)).toBe('Your email is already confirmed.');
  });

  it('sends at most emailsPerDay emails a day, for everyone together', async () => {
    const limited = makeApp({ emailsPerDay: 1 });
    await signUp('one', 'one@example.com', limited);
    await signUp('two', 'two@example.com', limited);
    expect(sent.map((email) => email.to)).toEqual(['one@example.com']);
  });
});

describe('logging in', () => {
  it('works with the username or the email, ignoring their case', async () => {
    await signUpVolo();
    for (const login of ['Volo', 'volo', ' VOLO ', 'volo@example.com', 'VOLO@example.COM']) {
      const response = await logIn(login);
      expect(response.status, login).toBe(200);
      const body = (await response.json()) as { token: string; account: { username: string; wrappedDataKey: string } };
      expect(body.account.username).toBe('Volo');
      expect(body.account.wrappedDataKey).toBe(WRAPPED_DATA_KEY);
      expect((await requestWith(body.token, '/api/accounts/me')).status).toBe(200);
    }
  });

  it('gives the same answer for a wrong password and an unknown user', async () => {
    await signUpVolo();
    for (const response of [await logIn('volo', 'wrong password'), await logIn('elminster'), await logIn('a@b.c')]) {
      expect(response.status).toBe(401);
      expect(await errorOf(response)).toBe('Wrong username or password.');
    }
  });

  it('gives the account’s salt, and one that looks the same for a login with no account', async () => {
    await signUpVolo();
    const salt = async (login: string) => (await postJson('/api/sessions/salt', { login })).json();
    const stored = { kdfSalt: passwordSettings().kdfSalt, kdfIterations: 600_000 };
    for (const login of ['volo', ' VOLO ', 'volo@example.com']) expect(await salt(login)).toEqual(stored);

    const made = (await salt('elminster')) as { kdfSalt: string; kdfIterations: number };
    expect(made.kdfSalt).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(made.kdfSalt).not.toBe(stored.kdfSalt);
    expect(made.kdfIterations).toBe(600_000);
    expect(await salt('ELMINSTER')).toEqual(made);
    expect(await salt('khelben')).not.toEqual(made);
  });

  it('never gives out a wrapped data key without a login', async () => {
    await signUpVolo();
    const answers = [await postJson('/api/sessions/salt', { login: 'volo' }), await logIn('volo', 'wrong password')];
    for (const answer of answers) {
      const text = await answer.text();
      expect(text).not.toContain(WRAPPED_DATA_KEY);
      expect(text).not.toContain(RECOVERY_WRAPPED_DATA_KEY);
    }
  });

  it('stops after 10 wrong passwords for 15 minutes', async () => {
    await signUpVolo();
    for (let index = 0; index < 10; index++) expect((await logIn('volo', `guess ${index}`)).status).toBe(401);
    const refused = await logIn('Volo');
    expect(refused.status).toBe(429);
    expect(await errorOf(refused)).toBe('Too many wrong passwords. Wait 15 minutes and try again.');
    // Counted per name: the email is another name for the same account, but a guesser has to pick one.
    expect((await logIn('volo@example.com')).status).toBe(200);

    clock.now += 15 * 60 * 1000 + 1;
    expect((await logIn('volo')).status).toBe(200);
  });

  it('can be undone: logging out ends only that session', async () => {
    const first = await signUpVolo();
    const second = await tokenOf(await logIn('volo'));
    expect((await requestWith(first, '/api/sessions/current', { method: 'DELETE' })).status).toBe(204);
    expect((await requestWith(first, '/api/accounts/me')).status).toBe(401);
    expect((await requestWith(second, '/api/accounts/me')).status).toBe(200);
  });

  it('lasts until the session goes 90 days unused', async () => {
    const token = await signUpVolo();
    await pool.query("UPDATE sessions SET last_used_at = now() - interval '89 days'");
    expect((await requestWith(token, '/api/accounts/me')).status).toBe(200); // and that use renews it
    await pool.query("UPDATE sessions SET last_used_at = now() - interval '91 days'");
    expect((await requestWith(token, '/api/accounts/me')).status).toBe(401);
  });

  it('is required: missing, malformed, and unknown tokens get 401 everywhere', async () => {
    const token = await newAccount();
    expect((await put(token)).status).toBe(200);
    const routes: [string, string][] = [
      ['GET', '/api/accounts/me'],
      ['DELETE', '/api/accounts/me'],
      ['POST', '/api/accounts/me/password'],
      ['POST', '/api/accounts/me/data-key'],
      ['POST', '/api/accounts/me/recovery-key'],
      ['POST', '/api/accounts/me/recover'],
      ['POST', '/api/accounts/me/recovery-code'],
      ['POST', '/api/accounts/me/verification'],
      ['DELETE', '/api/sessions/current'],
      ['GET', '/api/campaigns'],
      ['GET', `/api/campaigns/${sampleId}`],
      ['PUT', `/api/campaigns/${sampleId}`],
      ['DELETE', `/api/campaigns/${sampleId}`],
    ];
    const unknown = 'A'.repeat(43);
    for (const authorization of [undefined, 'Bearer not-a-token', `Bearer ${unknown}`, `Basic ${token}`]) {
      for (const [method, path] of routes) {
        const headers: Record<string, string> = authorization ? { Authorization: authorization } : {};
        const response = await app.request(path, { method, headers });
        expect(response.status, `${method} ${path} with ${authorization}`).toBe(401);
        expect(await errorOf(response)).toBe('You’ve been logged out. Log in again.');
      }
    }
    expect((await requestWith(token, '/api/campaigns')).status).toBe(200);
  });
});

describe('changing the password', () => {
  function change(
    token: string,
    current: string,
    password: string,
    wrappedDataKey: string | undefined = NEW_WRAPPED_KEY,
  ) {
    const form = { currentLoginSecret: loginSecretOf(current), ...passwordSettings(password), wrappedDataKey };
    return postJson('/api/accounts/me/password', form, token);
  }

  it('needs the current password', async () => {
    const token = await signUpVolo();
    const wrong = await change(token, 'not it at all', 'a new password');
    expect(wrong.status).toBe(403);
    expect(await errorOf(wrong)).toBe('That password isn’t right.');
    expect((await me(token)).wrappedDataKey).toBe(WRAPPED_DATA_KEY);
    expect((await logIn('volo')).status).toBe(200);
  });

  it('stores the data key wrapped for the new password, and leaves the backups alone', async () => {
    const token = await verifiedVolo();
    await put(token);
    const before = new Uint8Array(await (await requestWith(token, `/api/campaigns/${sampleId}`)).arrayBuffer());

    expect((await change(token, PASSWORD, 'a new password')).status).toBe(204);

    expect((await me(token)).wrappedDataKey).toBe(NEW_WRAPPED_KEY);
    const after = new Uint8Array(await (await requestWith(token, `/api/campaigns/${sampleId}`)).arrayBuffer());
    expect(after).toEqual(before);
  });

  it('refuses an account with a data key unless the key is wrapped again', async () => {
    const token = await signUpVolo();
    const form = { currentLoginSecret: loginSecretOf(), ...passwordSettings('a new password') };
    const response = await postJson('/api/accounts/me/password', form, token);
    expect(response.status).toBe(409);
    expect((await logIn('volo')).status).toBe(200);
  });

  it('logs out every other browser, and keeps this one logged in', async () => {
    const token = await signUpVolo();
    const elsewhere = await tokenOf(await logIn('volo'));
    expect((await change(token, PASSWORD, 'a new password')).status).toBe(204);

    expect((await requestWith(token, '/api/accounts/me')).status).toBe(200);
    expect((await requestWith(elsewhere, '/api/accounts/me')).status).toBe(401);
    expect((await logIn('volo')).status).toBe(401);
    expect((await logIn('volo', 'a new password')).status).toBe(200);
  });

  it('stops reset links sent before it', async () => {
    const token = await signUpVolo();
    const link = await resetLink();
    expect((await change(token, PASSWORD, 'a new password')).status).toBe(204);
    expect((await resetWithCode(link)).status).toBe(400);
  });
});

describe('resetting a forgotten password', () => {
  it('gives the same answer whether or not the email has an account', async () => {
    await signUpVolo();
    sent.length = 0;
    expect((await forgot('nobody@example.com')).status).toBe(202);
    expect((await forgot('not an email')).status).toBe(202);
    expect(sent).toHaveLength(0);

    expect((await forgot('VOLO@example.com')).status).toBe(202);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'Volo@Example.com', subject: 'Reset your AC Notes password' });
    expect(sent[0]?.text).toContain(`${ORIGIN}/#/reset-password/`);
    expect(sent[0]?.text).toContain('recovery code');
  });

  it('with the recovery code, keeps the backups and logs out everywhere else', async () => {
    const old = await verifiedVolo();
    await put(old);

    const response = await resetWithCode(await resetLink());
    expect(response.status).toBe(200);
    const body = (await response.json()) as { token: string; account: AccountAnswer & { emailVerified: boolean } };
    expect(body.account).toMatchObject({
      emailVerified: true,
      backupState: 'ready',
      backupsDeleteAt: null,
      wrappedDataKey: NEW_WRAPPED_KEY,
      campaignCount: 1,
    });

    expect((await requestWith(old, '/api/accounts/me')).status).toBe(401);
    expect((await requestWith(body.token, `/api/campaigns/${sampleId}`)).status).toBe(200);
    expect((await logIn('volo')).status).toBe(401);
    expect((await logIn('volo', 'a brand new password')).status).toBe(200);
  });

  it('confirms the email, since opening the link proves the address works', async () => {
    await signUpVolo();
    const response = await resetWithCode(await resetLink());
    const body = (await response.json()) as { account: { emailVerified: boolean } };
    expect(body.account.emailVerified).toBe(true);
  });

  it('gives the wrapped key only for the right recovery proof and a working link', async () => {
    await signUpVolo();
    const link = await resetLink();
    const ask = (token: string, recoveryProof: string) =>
      postJson('/api/password-resets/recovery-key', { token, recoveryProof });

    const wrong = await ask(link, loginSecretOf('not the code'));
    expect(wrong.status).toBe(403);
    expect(await errorOf(wrong)).toBe('That recovery code isn’t right.');

    expect((await ask('A'.repeat(43), RECOVERY_PROOF)).status).toBe(400);
    const right = await ask(link, RECOVERY_PROOF);
    expect(right.status).toBe(200);
    expect(await right.json()).toEqual({
      recoveryWrappedDataKey: RECOVERY_WRAPPED_DATA_KEY,
      keyGeneration: 1,
      oldKey: false,
    });
  });

  it('keeps the link and changes nothing when the recovery code is wrong', async () => {
    const old = await signUpVolo();
    const link = await resetLink();
    const wrong = await resetWithCode(link, 'a brand new password', loginSecretOf('not the code'));
    expect(wrong.status).toBe(403);
    expect((await me(old)).wrappedDataKey).toBe(WRAPPED_DATA_KEY);
    expect((await logIn('volo')).status).toBe(200);
    expect((await resetWithCode(link)).status).toBe(200);
  });

  it('works once per link, not after an hour, and not with a confirmation link', async () => {
    await signUpVolo();
    const confirmation = linkToken('Volo@Example.com');
    expect((await resetWithCode(confirmation)).status).toBe(400);

    const link = await resetLink();
    expect((await resetWithCode(link)).status).toBe(200);
    const reused = await resetWithCode(link, 'another new password');
    expect(reused.status).toBe(400);
    expect(await errorOf(reused)).toBe('This link has expired or was already used. Ask for a new one.');

    const expired = await resetLink();
    await pool.query("UPDATE email_tokens SET expires_at = now() - interval '1 second' WHERE purpose = 'reset'");
    expect((await resetWithCode(expired, 'another new password')).status).toBe(400);
    expect((await logIn('volo', 'a brand new password')).status).toBe(200);
  });

  it('lets someone locked out by wrong passwords back in', async () => {
    await signUpVolo();
    for (let index = 0; index < 10; index++) await logIn('volo', `guess ${index}`);
    expect((await resetWithCode(await resetLink())).status).toBe(200);
    expect((await logIn('volo', 'a brand new password')).status).toBe(200);
  });
});

describe('resetting without the recovery code', () => {
  it('with no backups, leaves the account needing a new data key', async () => {
    await signUpVolo();
    const response = await resetWithoutCode(await resetLink());
    expect(response.status).toBe(200);
    const body = (await response.json()) as { token: string; account: AccountAnswer };
    expect(body.account).toMatchObject({ backupState: 'none', wrappedDataKey: null, backupsDeleteAt: null });

    // It can't back up until it has one, since nothing could open what it stored.
    expect((await put(body.token)).status).toBe(409);
    const newKey = { ...NEW_DATA_KEY, wrappedDataKey: NEW_WRAPPED_KEY };
    const wrong = { loginSecret: loginSecretOf('a mistyped password'), ...newKey };
    expect((await postJson('/api/accounts/me/data-key', wrong, body.token)).status).toBe(403);
    expect((await me(body.token)).backupState).toBe('none');
    const right = { loginSecret: loginSecretOf('a brand new password'), ...newKey };
    expect((await postJson('/api/accounts/me/data-key', right, body.token)).status).toBe(204);
    expect(await me(body.token)).toMatchObject({ backupState: 'ready', wrappedDataKey: NEW_WRAPPED_KEY });
    expect((await put(body.token)).status).toBe(200);
  });

  it('with backups, gives them 30 days, and clears the copy of the key the old password opened', async () => {
    const token = await lockedVolo();
    const account = await me(token);
    expect(account).toMatchObject({ backupState: 'locked', wrappedDataKey: null, campaignCount: 1 });
    const days = (Date.parse(account.backupsDeleteAt ?? '') - Date.now()) / (24 * 60 * 60 * 1000);
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
    expect(await campaignCount()).toBe(1);
  });

  it('tells the owner by email', async () => {
    const token = await lockedVolo();
    const notice = sent.at(-1);
    expect(notice).toMatchObject({ to: 'Volo@Example.com', subject: 'Your AC Notes online backups will be deleted' });
    expect(notice?.text).toContain((await me(token)).backupsDeleteAt?.slice(0, 10));
    expect(notice?.text).toContain('recovery code');
  });

  it('never moves the date with another reset', async () => {
    const token = await lockedVolo();
    await pool.query("UPDATE owners SET backups_delete_at = now() + interval '3 days'");
    const before = (await me(token)).backupsDeleteAt;

    const response = await resetWithoutCode(await resetLink(), 'yet another password');
    expect(response.status).toBe(200);
    const body = (await response.json()) as { account: AccountAnswer };
    expect(body.account.backupsDeleteAt).toBe(before);
  });

  it('refuses everything that would replace or delete the backups', async () => {
    const token = await lockedVolo();
    const stillLocked = async (response: Response) => {
      expect(response.status).toBe(423);
      expect(await errorOf(response)).toContain('they’ll be deleted on');
    };

    await stillLocked(await put(token));
    await stillLocked(await requestWith(token, `/api/campaigns/${sampleId}`, { method: 'DELETE' }));
    const secret = loginSecretOf('a brand new password');
    await stillLocked(await postJson('/api/accounts/me', { loginSecret: secret }, token, 'DELETE'));
    const newCode = {
      loginSecret: secret,
      recoveryProof: loginSecretOf('a new code'),
      recoveryWrappedDataKey: NEW_WRAPPED_KEY,
    };
    await stillLocked(await postJson('/api/accounts/me/recovery-code', newCode, token));

    const newKey = { loginSecret: secret, ...NEW_DATA_KEY };
    expect((await postJson('/api/accounts/me/data-key', newKey, token)).status).toBe(409);
    expect(await campaignCount()).toBe(1);
    expect(await me(token)).toMatchObject({ backupState: 'locked' });
    // The recovery code still opens them.
    const key = await postJson('/api/accounts/me/recovery-key', { recoveryProof: RECOVERY_PROOF }, token);
    expect(key.status).toBe(200);
  });

  it('refuses an upload that was already under way when the password was reset', async () => {
    const token = await verifiedVolo();
    expect((await put(token)).status).toBe(200);

    // Holds the images of the upload, which come before the transaction, until the reset is done.
    let release = () => {};
    const released = new Promise<void>((resolve) => (release = resolve));
    let started = () => {};
    const uploading = new Promise<void>((resolve) => (started = resolve));
    const objects = new Map<string, Uint8Array>();
    const target = makeApp(undefined, {
      put: async (key, bytes) => {
        started();
        await released;
        objects.set(key, bytes);
      },
      get: async () => new Uint8Array(),
      delete: async (keys) => keys.forEach((key) => objects.delete(key)),
      list: async () => [],
    });

    const upload = put(token, target);
    await uploading;
    expect((await resetWithoutCode(await resetLink())).status).toBe(200);
    release();

    expect((await upload).status).toBe(423);
    expect(objects.size).toBe(0); // what it uploaded is deleted again
    const stored = await pool.query<{ object_key: string | null }>('SELECT object_key FROM images');
    expect(stored.rows.every((row) => row.object_key === null)).toBe(true);
    expect(await campaignCount()).toBe(1);
  });

  describe('cancelling', () => {
    it('with the recovery code and password, keeps the backups and logs out everywhere else', async () => {
      const token = await lockedVolo();
      const elsewhere = await tokenOf(await logIn('volo', 'a brand new password'));

      expect((await cancelDeletion(token)).status).toBe(204);

      expect(await me(token)).toMatchObject({
        backupState: 'ready',
        wrappedDataKey: NEW_WRAPPED_KEY,
        backupsDeleteAt: null,
      });
      expect((await requestWith(elsewhere, '/api/accounts/me')).status).toBe(401);
      expect((await put(token)).status).toBe(200);
    });

    it('can’t be done with noise: without the proof, nothing changes', async () => {
      const token = await lockedVolo();
      const before = (await me(token)).backupsDeleteAt;

      const response = await cancelDeletion(token, loginSecretOf('a guess at the code'));

      expect(response.status).toBe(403);
      expect(await errorOf(response)).toBe('That recovery code isn’t right.');
      expect(await me(token)).toMatchObject({ backupState: 'locked', wrappedDataKey: null, backupsDeleteAt: before });
      expect((await requestWith(token, `/api/campaigns/${sampleId}`, { method: 'DELETE' })).status).toBe(423);
    });

    it('never gives the recovery copy of the key for a wrong proof', async () => {
      const token = await lockedVolo();
      const response = await postJson(
        '/api/accounts/me/recovery-key',
        { recoveryProof: loginSecretOf('a guess') },
        token,
      );
      expect(response.status).toBe(403);
      expect(await response.text()).not.toContain(RECOVERY_WRAPPED_DATA_KEY);
    });

    it('needs the password', async () => {
      const token = await lockedVolo();
      expect((await cancelDeletion(token, RECOVERY_PROOF, 'not the password')).status).toBe(403);
      expect(await me(token)).toMatchObject({ backupState: 'locked' });
    });

    it('is refused when the backups aren’t locked', async () => {
      const token = await verifiedVolo();
      expect((await cancelDeletion(token, RECOVERY_PROOF, PASSWORD)).status).toBe(409);
      expect((await me(token)).wrappedDataKey).toBe(WRAPPED_DATA_KEY);
    });

    it('also happens with a later reset link and the code', async () => {
      await lockedVolo();
      const response = await resetWithCode(await resetLink(), 'the password at last');
      expect(response.status).toBe(200);
      const body = (await response.json()) as { token: string; account: AccountAnswer };
      expect(body.account).toMatchObject({
        backupState: 'ready',
        backupsDeleteAt: null,
        wrappedDataKey: NEW_WRAPPED_KEY,
      });
      expect((await put(body.token)).status).toBe(200);
    });
  });

  describe('when the date comes', () => {
    const dateHasPassed = () =>
      pool.query(
        "UPDATE owners SET backups_delete_at = now() - interval '1 second' WHERE backups_delete_at IS NOT NULL",
      );

    it('deletes the backups and the recovery copy, and the account starts over', async () => {
      const token = await lockedVolo();
      const other = await newAccount();
      expect((await put(other)).status).toBe(200);
      await dateHasPassed();

      const account = await me(token);

      expect(account).toMatchObject({
        backupState: 'none',
        backupsDeleteAt: null,
        wrappedDataKey: null,
        campaignCount: 0,
      });
      expect(await campaignCount()).toBe(1); // the other account's
      const stored = await pool.query(
        'SELECT recovery_hash, recovery_wrapped_data_key FROM owners WHERE username = $1',
        ['Volo'],
      );
      expect(stored.rows).toEqual([{ recovery_hash: null, recovery_wrapped_data_key: null }]);

      const newKey = { loginSecret: loginSecretOf('a brand new password'), ...NEW_DATA_KEY };
      expect((await postJson('/api/accounts/me/data-key', newKey, token)).status).toBe(204);
      expect((await put(token)).status).toBe(200);
    });

    it('is too late to cancel, and for the recovery code to open anything', async () => {
      const token = await lockedVolo();
      await dateHasPassed();
      expect((await cancelDeletion(token)).status).toBe(409);
      expect((await postJson('/api/accounts/me/recovery-key', { recoveryProof: RECOVERY_PROOF }, token)).status).toBe(
        403,
      );
      expect(await campaignCount()).toBe(0);
    });

    it('happens on logging in too', async () => {
      await lockedVolo();
      await dateHasPassed();
      const response = await logIn('volo', 'a brand new password');
      const body = (await response.json()) as { account: AccountAnswer };
      expect(body.account).toMatchObject({ backupState: 'none', campaignCount: 0 });
      expect(await campaignCount()).toBe(0);
    });

    it('happens on a reset link too, so the code can’t reach what is due', async () => {
      await lockedVolo();
      const link = await resetLink();
      await dateHasPassed();
      expect((await resetWithCode(link)).status).toBe(403);
      expect(await campaignCount()).toBe(0);
    });

    it('doesn’t touch backups whose date hasn’t come', async () => {
      const token = await lockedVolo();
      expect(await me(token)).toMatchObject({ backupState: 'locked', campaignCount: 1 });
      expect(await campaignCount()).toBe(1);
    });
  });
});

describe('giving a new data key', () => {
  it('is refused for an account that has one, so a session alone can’t replace it', async () => {
    const token = await signUpVolo();
    const form = { loginSecret: loginSecretOf(), ...NEW_DATA_KEY, wrappedDataKey: NEW_WRAPPED_KEY };
    const response = await postJson('/api/accounts/me/data-key', form, token);
    expect(response.status).toBe(409);
    expect((await me(token)).wrappedDataKey).toBe(WRAPPED_DATA_KEY);
  });
});

describe('replacing the recovery code', () => {
  const newCode = { recoveryProof: loginSecretOf('a new code'), recoveryWrappedDataKey: NEW_WRAPPED_KEY };

  it('needs the password', async () => {
    const token = await signUpVolo();
    const form = { loginSecret: loginSecretOf('not the password'), ...newCode };
    expect((await postJson('/api/accounts/me/recovery-code', form, token)).status).toBe(403);
    expect((await postJson('/api/accounts/me/recovery-key', { recoveryProof: RECOVERY_PROOF }, token)).status).toBe(
      200,
    );
  });

  it('makes the old code stop working', async () => {
    const token = await signUpVolo();
    const form = { loginSecret: loginSecretOf(), ...newCode };
    expect((await postJson('/api/accounts/me/recovery-code', form, token)).status).toBe(204);

    const ask = (recoveryProof: string) => postJson('/api/accounts/me/recovery-key', { recoveryProof }, token);
    expect((await ask(RECOVERY_PROOF)).status).toBe(403);
    const answer = await ask(newCode.recoveryProof);
    expect(await answer.json()).toEqual({ recoveryWrappedDataKey: NEW_WRAPPED_KEY, keyGeneration: 1, oldKey: false });
  });
});

describe('deleting the account', () => {
  it('needs the password, and deletes every backup and session', async () => {
    const token = await newAccount();
    const other = await newAccount();
    expect((await put(token)).status).toBe(200);
    expect((await put(other)).status).toBe(200);

    const wrong = await postJson(
      '/api/accounts/me',
      { loginSecret: loginSecretOf('not the password') },
      token,
      'DELETE',
    );
    expect(wrong.status).toBe(403);
    expect((await postJson('/api/accounts/me', { loginSecret: loginSecretOf() }, token, 'DELETE')).status).toBe(204);

    expect((await requestWith(token, '/api/campaigns')).status).toBe(401);
    const left = await pool.query(
      'SELECT (SELECT count(*) FROM campaigns)::int AS campaigns, (SELECT count(*) FROM sessions)::int AS sessions',
    );
    expect(left.rows).toEqual([{ campaigns: 1, sessions: 1 }]);
    expect((await requestWith(other, `/api/campaigns/${sampleId}`)).status).toBe(200);
  });
});

describe('what the server stores for a backup', () => {
  it('still refuses plain text from a logged-in account', async () => {
    const token = await newAccount();
    const backup = makeBackup();
    backup.notes[0]!.body = 'plain';
    const init = { method: 'PUT', body: backupToZip(backup), headers: { 'Content-Type': 'application/zip' } };
    expect((await requestWith(token, `/api/campaigns/${backup.campaign.id}`, init)).status).toBe(400);
  });
});
