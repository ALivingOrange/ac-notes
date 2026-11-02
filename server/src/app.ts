// The HTTP API. Kept apart from index.ts so the tests can call the routes
// directly, without opening a port.
//
//   GET    /api/health                       { ok: true }
//   POST   /api/accounts                     sign up { username, email, password }: 201 { token, account }
//   POST   /api/sessions                     log in { login (username or email), password }: { token, account }
//   DELETE /api/sessions/current             log out
//   GET    /api/accounts/me                  the account: { username, email, emailVerified, createdAt,
//                                            usedBytes, quotaBytes, campaignCount }
//   DELETE /api/accounts/me                  delete the account and its backups { password }
//   POST   /api/accounts/me/password         change the password { currentPassword, newPassword }
//   POST   /api/accounts/me/verification     send the confirmation email again
//   POST   /api/email-verifications          confirm an email { token } (from the emailed link)
//   POST   /api/password-resets              email a reset link { email }: always 202
//   POST   /api/password-resets/complete     choose a new password { token, newPassword }: { token, account }
//   GET    /api/campaigns                    summaries of the account's stored campaigns
//   GET    /api/campaigns/:id                the campaign's backup zip
//   PUT    /api/campaigns/:id                store a backup zip (replaces what was stored); needs a confirmed email
//   DELETE /api/campaigns/:id                delete the stored copy
//
// The /me, /sessions/current, and campaign routes need "Authorization:
// Bearer <session token>" (from signing up or logging in), and only ever see
// that account's campaigns: another account's campaign is "not found".
// Errors are JSON: { "error": "<message for the user>" }.

import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import type pg from 'pg';
import { emailProblem, usernameProblem } from './accounts.js';
import { backupFromZip, backupToZip, BackupFormatError, BackupTooLargeError, isUuid } from './backupFormat.js';
import {
  AccountTakenError,
  countRecentEmails,
  createAccount,
  createEmailToken,
  createSession,
  deleteCampaign,
  deleteOtherSessions,
  deleteOwner,
  deleteResetTokens,
  deleteSession,
  findAccountForLogin,
  findSession,
  getAccount,
  getCampaignBackup,
  getCampaignSummary,
  getPasswordHash,
  listCampaigns,
  markEmailVerified,
  QuotaExceededError,
  RecordsTakenError,
  saveCampaignBackup,
  ServerFullError,
  setPasswordHash,
  useEmailToken,
  type EmailPurpose,
  type StorageLimits,
} from './db.js';
import type { Mailer } from './mailer.js';
import { DUMMY_HASH, hashPassword, MAX_PASSWORD_LENGTH, passwordProblem, verifyPassword } from './passwords.js';
import { isToken } from './tokens.js';

/** Largest backup the server accepts. Map images make up most of a backup. */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/** Largest request body the account routes accept: a few short strings. */
const MAX_FORM_BYTES = 10 * 1024;

const MB = 1024 * 1024;

/** Limits that keep one person (or a script) from filling the free database or the email allowance. */
export interface Limits extends StorageLimits {
  /** Most accounts the server makes in any hour, for everyone together. */
  signupsPerHour: number;
  /** Most emails the server sends in any day, for everyone together (a free Gmail account's relay allows 100). */
  emailsPerDay: number;
}

export const DEFAULT_LIMITS: Limits = {
  // Room for about 20 accounts that fill theirs, and many more that don't.
  ownerQuotaBytes: 20 * MB,
  // Under the 0.5 GB that Neon's free plan allows, leaving room for indexes.
  totalQuotaBytes: 400 * MB,
  signupsPerHour: 60,
  emailsPerDay: 90,
};

/** Wrong passwords allowed for one username or email in LOGIN_WINDOW_MS, before logging in is refused. */
const LOGIN_FAILURES = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

/** Most emails one account is sent in an hour. */
const EMAILS_PER_ACCOUNT_HOUR = 5;

/** How long the links in emails work. */
const VERIFY_LINK_MINUTES = 24 * 60;
const RESET_LINK_MINUTES = 60;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

export interface AppOptions {
  pool: pg.Pool;
  /** Origins the app is served from, e.g. "https://ac-notes.vercel.app". Browsers block the rest. */
  clientOrigins: string[];
  /** Sends the confirmation and password reset emails. */
  mailer: Mailer;
  /** Where the app is, for the links in emails, e.g. "https://ac-notes.vercel.app". */
  appUrl: string;
  /** Defaults to DEFAULT_LIMITS. */
  limits?: Partial<Limits>;
  /** The time in milliseconds, for the rate limits. Tests pass a fake clock. */
  now?: () => number;
}

/** What the routes behind requireSession can read from the context. */
interface Env {
  Variables: { ownerId: string; emailVerified: boolean; token: string };
}

type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 413 | 429 | 500 | 502 | 507;

function errorResponse(c: Context, status: ErrorStatus, error: string) {
  return c.json({ error }, status);
}

/** Thrown by the request readers below; answered as a 400 with its message. */
class BadRequest extends Error {}

const LOGGED_OUT = 'You’ve been logged out. Log in again.';
const NO_BACKUP = 'There is no online backup of this campaign.';
const WRONG_LOGIN = 'Wrong username or password.';
const WRONG_PASSWORD = 'That password isn’t right.';
const BAD_LINK = 'This link has expired or was already used. Ask for a new one.';
const BUSY = 'Sorry, server’s busy. If this keeps happening the dev will get a thicker server. Try again later.';
const EMAIL_FAILED = 'The email couldn’t be sent. Try again later.';

/**
 * Allows at most `limit` events in any `windowMs`, counted for the whole
 * server. Not per IP address: behind Render's proxy, the address a request
 * says it comes from can be faked. Kept in memory, so it starts over when the
 * server restarts, which is fine for a limit this coarse.
 */
function slidingWindow(limit: number, windowMs: number, now: () => number): () => boolean {
  let times: number[] = [];
  return function tryTake() {
    const time = now();
    times = times.filter((earlier) => earlier > time - windowMs);
    if (times.length >= limit) return false;
    times.push(time);
    return true;
  };
}

/**
 * Counts wrong passwords per username or email, so a script can't try a
 * list of passwords against one account. Kept in memory, like slidingWindow.
 */
function failureCounter(limit: number, windowMs: number, now: () => number) {
  const failures = new Map<string, number[]>();
  function recent(key: string): number[] {
    const time = now();
    return (failures.get(key) ?? []).filter((earlier) => earlier > time - windowMs);
  }
  return {
    isBlocked: (key: string) => recent(key).length >= limit,
    record(key: string) {
      failures.set(key, [...recent(key), now()]);
      // Guessed names that never log in would pile up; forget the ones whose failures all expired.
      if (failures.size > 10_000) {
        for (const name of failures.keys()) if (recent(name).length === 0) failures.delete(name);
      }
    },
    clear: (key: string) => failures.delete(key),
  };
}

/** The request's JSON body, which must be an object. */
async function readForm(c: Context): Promise<Record<string, unknown>> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    throw new BadRequest('The request couldn’t be read.');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw new BadRequest('The request couldn’t be read.');
  }
  return body as Record<string, unknown>;
}

/** A string property of a form; `name` is how the message calls it. */
function readString(form: Record<string, unknown>, key: string, name: string): string {
  const value = form[key];
  if (typeof value !== 'string' || value === '') throw new BadRequest(`Enter your ${name}.`);
  return value;
}

export function createApp({
  pool,
  clientOrigins,
  mailer,
  appUrl,
  limits: limitOptions,
  now = Date.now,
}: AppOptions): Hono<Env> {
  const limits: Limits = { ...DEFAULT_LIMITS, ...limitOptions };
  const tryMakeAccount = slidingWindow(limits.signupsPerHour, HOUR_MS, now);
  const trySendEmail = slidingWindow(limits.emailsPerDay, DAY_MS, now);
  const loginFailures = failureCounter(LOGIN_FAILURES, LOGIN_WINDOW_MS, now);
  const app = new Hono<Env>();

  /** The account as the app sees it, or undefined if it is gone. */
  async function accountView(ownerId: string) {
    const account = await getAccount(pool, ownerId);
    return account && { ...account, quotaBytes: limits.ownerQuotaBytes };
  }

  /**
   * Emails a link with a new token, unless the account or the server has sent
   * too many emails lately. Returns whether it was sent.
   */
  async function sendLink(
    ownerId: string,
    to: string,
    purpose: EmailPurpose,
    write: (link: string) => { subject: string; text: string },
  ): Promise<boolean> {
    if ((await countRecentEmails(pool, ownerId)) >= EMAILS_PER_ACCOUNT_HOUR || !trySendEmail()) return false;
    const minutes = purpose === 'verify' ? VERIFY_LINK_MINUTES : RESET_LINK_MINUTES;
    const token = await createEmailToken(pool, ownerId, purpose, minutes);
    const page = purpose === 'verify' ? 'verify-email' : 'reset-password';
    try {
      await mailer.send({ to, ...write(`${appUrl}/#/${page}/${token}`) });
      return true;
    } catch (error) {
      console.error('An email couldn’t be sent:', error);
      return false;
    }
  }

  function sendVerification(ownerId: string, username: string, email: string) {
    return sendLink(ownerId, email, 'verify', (link) => ({
      subject: 'Confirm your email for AC Notes',
      text:
        `Hi ${username},\n\nTo confirm this is your email and turn on online backup, open this link:\n${link}\n\n` +
        'It works for 24 hours. If you didn’t make an AC Notes account, you can ignore this email.',
    }));
  }

  // First, so the browser's preflight requests are answered before the session is checked.
  app.use(
    '/api/*',
    cors({
      origin: clientOrigins,
      allowMethods: ['GET', 'POST', 'PUT', 'DELETE'],
      allowHeaders: ['Authorization', 'Content-Type'],
      maxAge: 600,
    }),
  );

  const formLimit = bodyLimit({
    maxSize: MAX_FORM_BYTES,
    onError: (c) => errorResponse(c, 413, 'The request is too large.'),
  });
  // "/x/*" covers "/x" too, in Hono.
  for (const path of ['/api/accounts/*', '/api/sessions/*', '/api/email-verifications', '/api/password-resets/*']) {
    app.use(path, formLimit);
  }

  /** Finds the session of the request's token, or answers 401. */
  const requireSession = createMiddleware<Env>(async (c, next) => {
    const match = /^Bearer (.+)$/i.exec(c.req.header('Authorization') ?? '');
    const token = match?.[1];
    const session = token !== undefined && isToken(token) ? await findSession(pool, token) : undefined;
    if (token === undefined || session === undefined) return errorResponse(c, 401, LOGGED_OUT);
    c.set('ownerId', session.ownerId);
    c.set('emailVerified', session.emailVerified);
    c.set('token', token);
    await next();
  });
  app.use('/api/accounts/me/*', requireSession);
  app.use('/api/sessions/current', requireSession);
  app.use('/api/campaigns/*', requireSession);

  app.get('/api/health', (c) => c.json({ ok: true }));

  // --- Signing up and logging in -------------------------------------------

  app.post('/api/accounts', async (c) => {
    const form = await readForm(c);
    const username = readString(form, 'username', 'username').trim();
    const email = readString(form, 'email', 'email').trim();
    const password = readString(form, 'password', 'password');
    const problem = usernameProblem(username) ?? emailProblem(email) ?? passwordProblem(password, username);
    if (problem) return errorResponse(c, 400, problem);
    if (!tryMakeAccount()) return errorResponse(c, 429, BUSY);

    let ownerId: string;
    try {
      ownerId = await createAccount(pool, { username, email, passwordHash: await hashPassword(password) });
    } catch (error) {
      if (error instanceof AccountTakenError) return errorResponse(c, 409, error.message);
      throw error;
    }
    // If the email can't be sent now, the app offers to send it again.
    await sendVerification(ownerId, username, email);
    const token = await createSession(pool, ownerId);
    return c.json({ token, account: await accountView(ownerId) }, 201);
  });

  app.post('/api/sessions', async (c) => {
    const form = await readForm(c);
    const login = readString(form, 'login', 'username or email').trim();
    const password = readString(form, 'password', 'password');
    const failureKey = login.toLowerCase();
    if (loginFailures.isBlocked(failureKey)) {
      return errorResponse(c, 429, 'Too many wrong passwords. Wait 15 minutes and try again.');
    }

    const candidate = await findAccountForLogin(pool, login);
    // Checked even without an account (against a dummy hash), so the answer takes as long either way.
    const matches =
      password.length <= MAX_PASSWORD_LENGTH && (await verifyPassword(password, candidate?.passwordHash ?? DUMMY_HASH));
    if (!candidate || !matches) {
      loginFailures.record(failureKey);
      return errorResponse(c, 401, WRONG_LOGIN);
    }
    loginFailures.clear(failureKey);
    const token = await createSession(pool, candidate.ownerId);
    return c.json({ token, account: await accountView(candidate.ownerId) });
  });

  app.delete('/api/sessions/current', async (c) => {
    await deleteSession(pool, c.var.token);
    return c.body(null, 204);
  });

  // --- The logged-in account -----------------------------------------------

  app.get('/api/accounts/me', async (c) => {
    const account = await accountView(c.var.ownerId);
    if (!account) return errorResponse(c, 401, LOGGED_OUT); // deleted since the middleware found it
    return c.json(account);
  });

  /** Answers 403 unless `password` is the account's password. */
  async function checkPassword(c: Context<Env>, password: string): Promise<Response | undefined> {
    const stored = await getPasswordHash(pool, c.var.ownerId);
    const matches = stored !== undefined && password.length <= MAX_PASSWORD_LENGTH && (await verifyPassword(password, stored));
    return matches ? undefined : errorResponse(c, 403, WRONG_PASSWORD);
  }

  app.delete('/api/accounts/me', async (c) => {
    const password = readString(await readForm(c), 'password', 'password');
    const refused = await checkPassword(c, password);
    if (refused) return refused;
    await deleteOwner(pool, c.var.ownerId);
    return c.body(null, 204);
  });

  app.post('/api/accounts/me/password', async (c) => {
    const form = await readForm(c);
    const currentPassword = readString(form, 'currentPassword', 'current password');
    const newPassword = readString(form, 'newPassword', 'new password');
    const refused = await checkPassword(c, currentPassword);
    if (refused) return refused;
    const account = await getAccount(pool, c.var.ownerId);
    const problem = account && passwordProblem(newPassword, account.username);
    if (problem) return errorResponse(c, 400, problem);

    await setPasswordHash(pool, c.var.ownerId, await hashPassword(newPassword));
    // Anyone who knew the old password is logged out; this browser stays logged in.
    await deleteOtherSessions(pool, c.var.ownerId, c.var.token);
    await deleteResetTokens(pool, c.var.ownerId);
    return c.body(null, 204);
  });

  app.post('/api/accounts/me/verification', async (c) => {
    const account = await getAccount(pool, c.var.ownerId);
    if (!account) return errorResponse(c, 401, LOGGED_OUT);
    if (account.emailVerified) return errorResponse(c, 400, 'Your email is already confirmed.');
    if (!(await sendVerification(c.var.ownerId, account.username, account.email))) {
      return errorResponse(c, 429, EMAIL_FAILED);
    }
    return c.body(null, 204);
  });

  // --- Links from emails -----------------------------------------------------
  // These need no session: the link may be opened in another browser.

  app.post('/api/email-verifications', async (c) => {
    const token = readString(await readForm(c), 'token', 'link');
    const ownerId = isToken(token) ? await useEmailToken(pool, token, 'verify') : undefined;
    if (!ownerId) return errorResponse(c, 400, BAD_LINK);
    await markEmailVerified(pool, ownerId);
    return c.body(null, 204);
  });

  app.post('/api/password-resets', async (c) => {
    const email = readString(await readForm(c), 'email', 'email').trim();
    const candidate = email.includes('@') ? await findAccountForLogin(pool, email) : undefined;
    if (candidate) {
      await sendLink(candidate.ownerId, candidate.email, 'reset', (link) => ({
        subject: 'Reset your AC Notes password',
        text:
          `Hi ${candidate.username},\n\nSomeone (hopefully you) asked to reset your AC Notes password. ` +
          `Choose a new one here:\n${link}\n\n` +
          'The link works for an hour. If it wasn’t you, ignore this email: your password hasn’t changed.',
      }));
    }
    // The same answer whether or not there is an account, so this doesn't tell who has one.
    return c.body(null, 202);
  });

  app.post('/api/password-resets/complete', async (c) => {
    const form = await readForm(c);
    const token = readString(form, 'token', 'link');
    const newPassword = readString(form, 'newPassword', 'new password');
    // The password is checked before the link is used up, so a too-short one can be fixed and sent again.
    const lengthProblem = passwordProblem(newPassword, '');
    if (lengthProblem) return errorResponse(c, 400, lengthProblem);
    const ownerId = isToken(token) ? await useEmailToken(pool, token, 'reset') : undefined;
    const account = ownerId && (await getAccount(pool, ownerId));
    if (!ownerId || !account) return errorResponse(c, 400, BAD_LINK);
    const problem = passwordProblem(newPassword, account.username);
    if (problem) return errorResponse(c, 400, problem);

    await setPasswordHash(pool, ownerId, await hashPassword(newPassword));
    // Opening the emailed link proves the address works.
    await markEmailVerified(pool, ownerId);
    await deleteOtherSessions(pool, ownerId);
    await deleteResetTokens(pool, ownerId);
    loginFailures.clear(account.username.toLowerCase());
    loginFailures.clear(account.email.toLowerCase());
    const sessionToken = await createSession(pool, ownerId);
    return c.json({ token: sessionToken, account: await accountView(ownerId) });
  });

  // --- Backups ---------------------------------------------------------------

  app.get('/api/campaigns', async (c) => c.json(await listCampaigns(pool, c.var.ownerId)));

  app.get('/api/campaigns/:id', async (c) => {
    const id = c.req.param('id');
    const backup = isUuid(id) ? await getCampaignBackup(pool, c.var.ownerId, id) : undefined;
    if (!backup) return errorResponse(c, 404, NO_BACKUP);
    return c.body(new Uint8Array(backupToZip(backup)), 200, { 'Content-Type': 'application/zip' });
  });

  app.put(
    '/api/campaigns/:id',
    bodyLimit({
      maxSize: MAX_UPLOAD_BYTES,
      onError: (c) => errorResponse(c, 413, 'This campaign is too large to back up (the limit is 50 MB for now. it will probably increase).'),
    }),
    async (c) => {
      if (!c.var.emailVerified) {
        return errorResponse(
          c,
          403,
          'Confirm your email first: open the link we emailed you (check your spam folder too).',
        );
      }
      const bytes = new Uint8Array(await c.req.arrayBuffer());
      let backup;
      try {
        backup = backupFromZip(bytes);
      } catch (error) {
        if (error instanceof BackupTooLargeError) return errorResponse(c, 413, error.message);
        if (error instanceof BackupFormatError) return errorResponse(c, 400, error.message);
        throw error;
      }
      const id = c.req.param('id');
      if (backup.campaign.id !== id) return errorResponse(c, 400, 'This backup is of a different campaign. If this happened on accident, it’s kind of a big deal, please let the dev know.');

      try {
        await saveCampaignBackup(pool, c.var.ownerId, backup, bytes.byteLength, limits);
      } catch (error) {
        if (error instanceof QuotaExceededError) return errorResponse(c, 413, error.message);
        if (error instanceof ServerFullError) return errorResponse(c, 507, error.message);
        if (error instanceof RecordsTakenError) return errorResponse(c, 409, error.message);
        throw error;
      }
      return c.json(await getCampaignSummary(pool, c.var.ownerId, id));
    },
  );

  app.delete('/api/campaigns/:id', async (c) => {
    const id = c.req.param('id');
    const deleted = isUuid(id) && (await deleteCampaign(pool, c.var.ownerId, id));
    if (!deleted) return errorResponse(c, 404, NO_BACKUP);
    return c.body(null, 204);
  });

  app.notFound((c) => errorResponse(c, 404, 'Not found.'));
  app.onError((error, c) => {
    // Some of Hono's middleware reports a bad request by throwing its response.
    if (error instanceof HTTPException) return error.getResponse();
    if (error instanceof BadRequest) return errorResponse(c, 400, error.message);
    console.error(error);
    return errorResponse(c, 500, 'Something went wrong on the server. Nothing was changed.');
  });

  return app;
}
