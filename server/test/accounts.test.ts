// Signing up, logging in, and the emailed links, against a real Postgres database (TEST_DATABASE_URL).

import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_LIMITS } from '../src/app.js';
import { backupFromZip } from '../src/backupFormat.js';
import { hashToken } from '../src/tokens.js';
import { ORIGIN, PASSWORD, sampleCampaignZip, useTestApp } from './helpers.js';

const { app, pool, clock, sent, makeApp, newAccount, requestWith, postJson, linkToken } = useTestApp();

const sampleId = backupFromZip(sampleCampaignZip()).campaign.id;

function signUp(username: string, email: string, password = PASSWORD, target = app) {
  return postJson('/api/accounts', { username, email, password }, undefined, 'POST', target);
}

function logIn(login: string, password = PASSWORD) {
  return postJson('/api/sessions', { login, password });
}

function put(token: string) {
  const init = { method: 'PUT', body: sampleCampaignZip(), headers: { 'Content-Type': 'application/zip' } };
  return requestWith(token, `/api/campaigns/${sampleId}`, init);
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

describe('signing up', () => {
  it('makes an account, logs it in, and emails a confirmation link', async () => {
    const response = await signUp(' Volo ', ' volo@example.com ');
    expect(response.status).toBe(201);
    const body = (await response.json()) as { token: string; account: unknown };
    expect(body.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body.account).toEqual({
      username: 'Volo',
      email: 'volo@example.com',
      emailVerified: false,
      createdAt: expect.any(String),
      usedBytes: 0,
      quotaBytes: DEFAULT_LIMITS.ownerQuotaBytes,
      campaignCount: 0,
    });
    expect((await requestWith(body.token, '/api/accounts/me')).status).toBe(200);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'volo@example.com', subject: 'Confirm your email for AC Notes' });
    expect(sent[0]?.text).toContain(`${ORIGIN}/#/verify-email/`);
    expect(sent[0]?.text).toContain('Hi Volo,');
  });

  it('stores only a scrypt hash of the password and a SHA-256 of the session token', async () => {
    const token = await signUpVolo();
    const owners = await pool.query<{ password_hash: string }>('SELECT * FROM owners');
    expect(owners.rows[0]?.password_hash).toMatch(/^scrypt\$32768\$8\$1\$[^$]+\$[^$]+$/);
    expect(JSON.stringify(owners.rows)).not.toContain(PASSWORD);

    const sessions = await pool.query<{ token_hash: Buffer }>('SELECT token_hash FROM sessions');
    expect(sessions.rows).toHaveLength(1);
    expect(sessions.rows[0]?.token_hash.equals(hashToken(token))).toBe(true);
  });

  it('checks the username, email, and password', async () => {
    const cases: [string, string, string, string][] = [
      ['vo', 'v@example.com', PASSWORD, 'Use at least 3 characters for your username.'],
      ['v'.repeat(31), 'v@example.com', PASSWORD, 'Use at most 30 characters for your username.'],
      ['volo the bard', 'v@example.com', PASSWORD, 'Use only letters, digits, _ and - in your username.'],
      ['volo@home', 'v@example.com', PASSWORD, 'Use only letters, digits, _ and - in your username.'],
      ['volo', 'volo', PASSWORD, 'That doesn’t look like an email address.'],
      ['volo', 'volo@', PASSWORD, 'That doesn’t look like an email address.'],
      ['volo', 'a@b@c', PASSWORD, 'That doesn’t look like an email address.'],
      ['volo', 'v@example.com', 'short', 'Use at least 8 characters for your password.'],
      ['volo', 'v@example.com', 'x'.repeat(201), 'Use at most 200 characters for your password.'],
      ['volothamp', 'v@example.com', 'VOLOTHAMP', 'Your password can’t be your username.'],
      ['', 'v@example.com', PASSWORD, 'Enter your username.'],
    ];
    for (const [username, email, password, message] of cases) {
      const response = await signUp(username, email, password);
      expect(response.status, username).toBe(400);
      expect(await errorOf(response)).toBe(message);
    }
    const notJson = await app.request('/api/accounts', { method: 'POST', body: 'hello' });
    expect(notJson.status).toBe(400);
    expect(sent).toHaveLength(0);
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
    expect((await signUp('one', 'one@example.com', PASSWORD, limited)).status).toBe(201);
    expect((await signUp('two', 'two@example.com', PASSWORD, limited)).status).toBe(201);
    const refused = await signUp('three', 'three@example.com', PASSWORD, limited);
    expect(refused.status).toBe(429);
    expect(await errorOf(refused)).toContain('Try again later');

    clock.now += 60 * 60 * 1000 + 1;
    expect((await signUp('three', 'three@example.com', PASSWORD, limited)).status).toBe(201);
  });

  it('still makes the account when the email can’t be sent', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const broken = makeApp(undefined, { mailer: { send: () => Promise.reject(new Error('the relay is down')) } });
    const response = await signUp('Volo', 'volo@example.com', PASSWORD, broken);
    expect(response.status).toBe(201);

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
    const me = (await (await requestWith(token, '/api/accounts/me')).json()) as { emailVerified: boolean };
    expect(me.emailVerified).toBe(true);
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
    await signUp('one', 'one@example.com', PASSWORD, limited);
    await signUp('two', 'two@example.com', PASSWORD, limited);
    expect(sent.map((email) => email.to)).toEqual(['one@example.com']);
  });
});

describe('logging in', () => {
  it('works with the username or the email, ignoring their case', async () => {
    await signUpVolo();
    for (const login of ['Volo', 'volo', ' VOLO ', 'volo@example.com', 'VOLO@example.COM']) {
      const response = await logIn(login);
      expect(response.status, login).toBe(200);
      const body = (await response.json()) as { token: string; account: { username: string } };
      expect(body.account.username).toBe('Volo');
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
  function change(token: string, currentPassword: string, newPassword: string) {
    return postJson('/api/accounts/me/password', { currentPassword, newPassword }, token);
  }

  it('needs the current password and a good new one', async () => {
    const token = await signUpVolo();
    const wrong = await change(token, 'not it at all', 'a new password');
    expect(wrong.status).toBe(403);
    expect(await errorOf(wrong)).toBe('That password isn’t right.');
    const short = await change(token, PASSWORD, 'short');
    expect(short.status).toBe(400);
    expect(await errorOf(short)).toBe('Use at least 8 characters for your password.');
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
});

describe('resetting a forgotten password', () => {
  function forgot(email: string) {
    return postJson('/api/password-resets', { email });
  }

  function complete(token: string, newPassword: string) {
    return postJson('/api/password-resets/complete', { token, newPassword });
  }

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
  });

  it('sets the new password, logs out everywhere else, and logs in', async () => {
    const old = await signUpVolo();
    await forgot('volo@example.com');
    const response = await complete(linkToken('Volo@Example.com'), 'a brand new password');
    expect(response.status).toBe(200);
    const body = (await response.json()) as { token: string; account: { emailVerified: boolean } };
    // Opening the link proved the email works.
    expect(body.account.emailVerified).toBe(true);

    expect((await requestWith(old, '/api/accounts/me')).status).toBe(401);
    expect((await requestWith(body.token, '/api/accounts/me')).status).toBe(200);
    expect((await logIn('volo')).status).toBe(401);
    expect((await logIn('volo', 'a brand new password')).status).toBe(200);
  });

  it('keeps the link for another try when the new password is too short', async () => {
    await signUpVolo();
    await forgot('volo@example.com');
    const link = linkToken('Volo@Example.com');
    const short = await complete(link, 'short');
    expect(short.status).toBe(400);
    expect(await errorOf(short)).toBe('Use at least 8 characters for your password.');
    expect((await complete(link, 'long enough now')).status).toBe(200);
  });

  it('works once per link, not after an hour, and not with a confirmation link', async () => {
    await signUpVolo();
    const confirmation = linkToken('Volo@Example.com');
    expect((await complete(confirmation, 'a brand new password')).status).toBe(400);

    await forgot('volo@example.com');
    const link = linkToken('Volo@Example.com');
    expect((await complete(link, 'a brand new password')).status).toBe(200);
    const reused = await complete(link, 'another new password');
    expect(reused.status).toBe(400);
    expect(await errorOf(reused)).toBe('This link has expired or was already used. Ask for a new one.');

    await forgot('volo@example.com');
    await pool.query("UPDATE email_tokens SET expires_at = now() - interval '1 second' WHERE purpose = 'reset'");
    expect((await complete(linkToken('Volo@Example.com'), 'another new password')).status).toBe(400);
    expect((await logIn('volo', 'a brand new password')).status).toBe(200);
  });

  it('lets someone locked out by wrong passwords back in', async () => {
    await signUpVolo();
    for (let index = 0; index < 10; index++) await logIn('volo', `guess ${index}`);
    await forgot('volo@example.com');
    expect((await complete(linkToken('Volo@Example.com'), 'a brand new password')).status).toBe(200);
    expect((await logIn('volo', 'a brand new password')).status).toBe(200);
  });
});

describe('deleting the account', () => {
  it('needs the password, and deletes every backup and session', async () => {
    const token = await newAccount();
    const other = await newAccount();
    expect((await put(token)).status).toBe(200);
    expect((await put(other)).status).toBe(200);

    const wrong = await postJson('/api/accounts/me', { password: 'not the password' }, token, 'DELETE');
    expect(wrong.status).toBe(403);
    expect((await postJson('/api/accounts/me', { password: PASSWORD }, token, 'DELETE')).status).toBe(204);

    expect((await requestWith(token, '/api/campaigns')).status).toBe(401);
    const left = await pool.query(
      'SELECT (SELECT count(*) FROM campaigns)::int AS campaigns, (SELECT count(*) FROM sessions)::int AS sessions',
    );
    expect(left.rows).toEqual([{ campaigns: 1, sessions: 1 }]);
    expect((await requestWith(other, `/api/campaigns/${sampleId}`)).status).toBe(200);
  });
});
