// The HTTP API. Kept apart from index.ts so the tests can call the routes
// directly, without opening a port.
//
//   GET    /api/health                       { ok: true }
//   GET    /api/status                       { slotsLeft, quotaBytes }: whether a new account would get online storage
//   POST   /api/accounts                     sign up { username, email, <password settings>, <new data key> }:
//                                            201 { token, account, emailSent }
//   POST   /api/sessions/salt                how to stretch a login's password { login }: { kdfSalt, kdfIterations }
//   POST   /api/sessions                     log in { login (username or email), loginSecret }: { token, account }
//   DELETE /api/sessions/current             log out
//   GET    /api/accounts/me                  the account: { username, email, emailVerified, createdAt, usedBytes,
//                                            quotaBytes, usedRecordBytes, recordsQuotaBytes, campaignCount,
//                                            wrappedDataKey, backupState, backupsDeleteAt, storageGranted,
//                                            accountDeleteAt, keyGeneration, oldWrappedDataKey,
//                                            oldBackupsDeleteAt, paid, paidUntil }
//   DELETE /api/accounts/me                  delete the account and its backups { loginSecret }
//   POST   /api/accounts/me/password         change the password { currentLoginSecret, <password settings>,
//                                            wrappedDataKey (unless the account has no such copy) }
//   POST   /api/accounts/me/data-key         give an account with none a new one, or a paid account with locked
//                                            backups a second one { loginSecret, <new data key> }
//   POST   /api/accounts/me/recovery-key     the data key wrapped for the recovery code { recoveryProof }:
//                                            { recoveryWrappedDataKey, keyGeneration, oldKey }
//   POST   /api/accounts/me/recover          keep backups waiting to be deleted { loginSecret, recoveryProof,
//                                            and wrappedDataKey (the newest key) or oldWrappedDataKey (an old one) }
//   POST   /api/accounts/me/recovery-code    replace the recovery code { loginSecret, recoveryProof,
//                                            recoveryWrappedDataKey }
//   POST   /api/accounts/me/verification     send the confirmation email again
//   POST   /api/email-verifications          confirm an email { token } (from the emailed link)
//   POST   /api/password-resets              email a reset link { email }: always 202
//   POST   /api/password-resets/recovery-key the data key wrapped for the recovery code { token, recoveryProof }:
//                                            { recoveryWrappedDataKey, keyGeneration, oldKey }
//   POST   /api/password-resets/complete     choose a new password { token, <password settings>, and either
//                                            recoveryProof and wrappedDataKey, or giveUpBackups: true }:
//                                            { token, account }
//   GET    /api/campaigns                    summaries of the account's stored campaigns
//   GET    /api/campaigns/:id                the campaign's backup zip
//   PUT    /api/campaigns/:id                store an encrypted backup zip (replaces what was stored); needs a
//                                            confirmed email and a free slot (or a paid account). Optional
//                                            ?keyGeneration=<n>: the data key the app encrypted it with
//   DELETE /api/campaigns/:id                delete the stored copy
//
// <password settings> are { loginSecret, kdfSalt, kdfIterations }, and <new data
// key> is { wrappedDataKey, recoveryProof, recoveryWrappedDataKey }. The app
// never sends the password or the recovery code, only values derived from them
// (see clientSecret.ts), and the data key only in encrypted form.
//
// The /me, /sessions/current, and campaign routes need "Authorization: Bearer
// <session token>" (from signing up or logging in), and only ever see that
// account's campaigns: another account's campaign is "not found".
// Errors are JSON: { "error": "<message for the user>" }.

import { createHash } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { createMiddleware } from 'hono/factory';
import { HTTPException } from 'hono/http-exception';
import type pg from 'pg';
import { emailProblem, usernameProblem } from './accounts.js';
import {
  backupFromZip,
  backupToZip,
  BackupFormatError,
  BackupTooLargeError,
  checkEncrypted,
  isCiphertext,
  isUuid,
  storedBytes,
} from './backupFormat.js';
import { clientSecretMatches, isClientSecret } from './clientSecret.js';
import {
  AccountTakenError,
  BackupsLockedError,
  cancelBackupDeletion,
  changePassword,
  completePasswordReset,
  countRecentEmails,
  createAccount,
  createEmailToken,
  createSession,
  deleteCampaign,
  deleteOwner,
  deleteSession,
  findAccountForLogin,
  findEmailToken,
  findSession,
  getAccount,
  grantFreeSlots,
  hasStorage,
  countSlotsLeft,
  getCampaignBackup,
  getCampaignSummary,
  getRecoveryWrappedKey,
  KeyStateError,
  listCampaigns,
  OldBackupsLockedError,
  loginSecretMatches,
  markEmailVerified,
  purgeDueBackups,
  QuotaExceededError,
  recordUse,
  RecordsTakenError,
  replaceRecoveryCode,
  saveCampaignBackup,
  ServerFullError,
  setNewDataKey,
  tryRecordEmail,
  useEmailToken,
  WrongRecoveryCodeError,
  type CleanupPeriods,
  type EmailPurpose,
  type NewDataKey,
  type PasswordSettings,
  type ResetKeys,
  type StorageLimits,
} from './db.js';
import type { ImageStore } from './imageStore.js';
import type { Mailer } from './mailer.js';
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
  /**
   * Most emails the server sends in any day, for everyone together (a free Gmail account's relay allows 100).
   * Counted in the database, so a restart doesn't start the count over.
   */
  emailsPerDay: number;
  /** How many accounts get online storage (see grantFreeSlots in db.ts). The rest wait for a slot. */
  freeSlots: number;
  /** Most uploads and restores running at once, for everyone together. */
  transfersAtOnce: number;
}

export const DEFAULT_LIMITS: Limits = {
  ownerQuotaBytes: 40 * MB,
  // Under the 1 GB on Neon's free plan (check the Neon dashboard), leaving room for indexes.
  totalQuotaBytes: 400 * MB,
  // Records always go to Postgres, even when images go to R2 (whose cap is far larger).
  ownerRecordsQuotaBytes: 10 * MB,
  recordsQuotaBytes: 400 * MB,
  signupsPerHour: 60,
  emailsPerDay: 90,
  // As many as there is room for: every account with a slot can fill its quota.
  freeSlots: 10,
  // The largest upload peaks at about 485 MB of the 512 MB on Render's free plan, so one at a time. The
  // rest are told to try again, rather than waiting with their bodies in memory.
  transfersAtOnce: 1,
};

/** How a new password is stretched, unless the app says more. The app refuses fewer, and the same goes here. */
const DEFAULT_KDF_ITERATIONS = 600_000;
const MAX_KDF_ITERATIONS = 10_000_000;

/** A password's salt: 16 bytes as base64. */
const KDF_SALT = /^[A-Za-z0-9+/]{21}[AQgw]==$/;

/** Wrong passwords allowed for one username or email in LOGIN_WINDOW_MS, before logging in is refused. */
const LOGIN_FAILURES = 10;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

/** Most emails one account is sent in an hour. */
const EMAILS_PER_ACCOUNT_HOUR = 5;

/** How long the links in emails work. */
const VERIFY_LINK_MINUTES = 24 * 60;
const RESET_LINK_MINUTES = 60;

/** How long backups wait after a password reset without the recovery code, in case the code turns up. */
export const BACKUP_DELETE_DELAY_DAYS = 30;

/**
 * How free accounts left unused are cleaned up, so their slots go to someone else (see cleanup.ts). Paid accounts
 * (owners.paid_until) are skipped.
 */
export const CLEANUP_PERIODS: CleanupPeriods = {
  // A free account with no backups is deleted 30 days after sign-up, or after its last backup went.
  emptyDeleteDays: 30,
  // A free account with backups, unused for 6 months, is emailed; 30 days after that email went, they are cleared.
  unusedNoticeMonths: 6,
  unusedClearDays: 30,
};

/** Most accounts each cleanup step handles in one run, so a start doesn't send a flood of email. */
export const CLEANUP_BATCH_SIZE = 10;

const HOUR_MS = 60 * 60 * 1000;

export interface AppOptions {
  pool: pg.Pool;
  /** Where map images are kept (R2). Without one, they are kept in Postgres. */
  imageStore?: ImageStore;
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
  /** Called after each request, without waiting for it: index.ts runs the cleanup if it is due (cleanupScheduler). */
  afterRequest?: () => void;
}

/** What the routes behind requireSession can read from the context. */
interface Env {
  Variables: {
    ownerId: string;
    emailVerified: boolean;
    backupsDeleteAt: Date | null;
    storageGranted: boolean;
    token: string;
  };
}

type ErrorStatus = 400 | 401 | 403 | 404 | 409 | 413 | 423 | 429 | 500 | 507;

function errorResponse(c: Context, status: ErrorStatus, error: string) {
  return c.json({ error }, status);
}

/** Thrown by the request readers below; answered as a 400 with its message. */
class BadRequest extends Error {}

const LOGGED_OUT = 'You’ve been logged out. Log in again.';
const NO_BACKUP = 'There is no online backup of this campaign.';
const ANOTHER_REQUEST = 'This account is still busy with another request. Wait for it to finish, then try again.';
const SERVER_BUSY = 'The backup server is busy with someone else’s backup. Try again in a minute.';
const WRONG_LOGIN = 'Wrong username or password.';
const WRONG_PASSWORD = 'That password isn’t right.';
const BAD_LINK = 'This link has expired or was already used. Ask for a new one.';
const TOO_MANY_SIGNUPS =
  'Sorry, server’s busy. If this keeps happening the dev will get a thicker server. Try again later.';
const EMAIL_FAILED = 'The email couldn’t be sent. Try again later.';
const UNREADABLE = 'The backup server couldn’t read that. Reload the app, then try again.';
const WAITING_FOR_SLOT =
  'Free online backup is full right now, so this account is waiting for a spot. ' +
  'You can still export your campaign to a file.';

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
    throw new BadRequest(UNREADABLE);
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new BadRequest(UNREADABLE);
  return body as Record<string, unknown>;
}

/** A string the user typed; `name` is how the message calls it. */
function readString(form: Record<string, unknown>, key: string, name: string): string {
  const value = form[key];
  if (typeof value !== 'string' || value === '') throw new BadRequest(`Enter your ${name}.`);
  return value;
}

/** A login secret or recovery proof. The app makes these, so a bad one is the app's fault, not the user's. */
function readSecret(form: Record<string, unknown>, key: string): string {
  const value = form[key];
  if (!isClientSecret(value)) throw new BadRequest(UNREADABLE);
  return value;
}

/** A data key in its encrypted form. */
function readWrappedKey(form: Record<string, unknown>, key: string): string {
  const value = form[key];
  if (!isCiphertext(value)) throw new BadRequest(UNREADABLE);
  return value;
}

function readPasswordSettings(form: Record<string, unknown>): PasswordSettings {
  const { kdfSalt, kdfIterations } = form;
  if (typeof kdfSalt !== 'string' || !KDF_SALT.test(kdfSalt)) throw new BadRequest(UNREADABLE);
  if (
    typeof kdfIterations !== 'number' ||
    !Number.isInteger(kdfIterations) ||
    kdfIterations < DEFAULT_KDF_ITERATIONS ||
    kdfIterations > MAX_KDF_ITERATIONS
  ) {
    throw new BadRequest(UNREADABLE);
  }
  return { loginSecret: readSecret(form, 'loginSecret'), kdfSalt, kdfIterations };
}

function readNewDataKey(form: Record<string, unknown>): NewDataKey {
  return {
    wrappedDataKey: readWrappedKey(form, 'wrappedDataKey'),
    recoveryProof: readSecret(form, 'recoveryProof'),
    recoveryWrappedDataKey: readWrappedKey(form, 'recoveryWrappedDataKey'),
  };
}

/**
 * The salt to give for a login with no account: always the same for the same
 * login, so it looks like a stored one. It isn't meant to hide who has an
 * account, which signing up already tells; it just lets the app go on to a
 * "wrong username or password" like any other.
 */
function saltForUnknownLogin(login: string): string {
  const hash = createHash('sha256').update(`ac-notes unknown login:${login.toLowerCase()}`).digest();
  return hash.subarray(0, 16).toString('base64');
}

export function createApp({
  pool,
  imageStore,
  clientOrigins,
  mailer,
  appUrl,
  limits: limitOptions,
  now = Date.now,
  afterRequest,
}: AppOptions): Hono<Env> {
  const limits: Limits = { ...DEFAULT_LIMITS, ...limitOptions };
  const tryMakeAccount = slidingWindow(limits.signupsPerHour, HOUR_MS, now);
  const trySendEmail = () => tryRecordEmail(pool, new Date(now()), limits.emailsPerDay);
  const loginFailures = failureCounter(LOGIN_FAILURES, LOGIN_WINDOW_MS, now);
  const app = new Hono<Env>();

  /**
   * The account as the app sees it, or undefined if it is gone. If its backups'
   * date has come, they go first, so it never sees a date in the past.
   */
  async function accountView(ownerId: string) {
    await purgeDueBackups(pool, imageStore, ownerId);
    let account = await getAccount(pool, ownerId, CLEANUP_PERIODS.emptyDeleteDays);
    // A safety net: slots are given when they free up, but if one is free, a waiting account gets it now.
    if (account?.emailVerified && !account.storageGranted && (await grantFreeSlots(pool, limits.freeSlots)) > 0) {
      account = await getAccount(pool, ownerId, CLEANUP_PERIODS.emptyDeleteDays);
    }
    return (
      account && { ...account, quotaBytes: limits.ownerQuotaBytes, recordsQuotaBytes: limits.ownerRecordsQuotaBytes }
    );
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
    if ((await countRecentEmails(pool, ownerId)) >= EMAILS_PER_ACCOUNT_HOUR || !(await trySendEmail())) return false;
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

  /**
   * Tells the owner their backups will be deleted, in case it wasn't them who reset the password. A paid account
   * can back up again at once, with a new key (see setNewDataKey in db.ts).
   */
  async function sendDeletionNotice(username: string, email: string, deleteAt: Date, paid: boolean) {
    if (!(await trySendEmail())) return;
    const date = deleteAt.toISOString().slice(0, 10);
    const paidNote = paid
      ? ' As a paid account, you can back up online again right away, with a new recovery code.'
      : '';
    try {
      await mailer.send({
        to: email,
        subject: 'Your AC Notes online backups will be deleted',
        text:
          `Hi ${username},\n\nYour AC Notes password was reset without the recovery code, so your online backups ` +
          `can’t be opened. They will be deleted on ${date}. Campaigns in your browser aren’t affected.${paidNote}\n\n` +
          'To keep your backups, log in before then and enter your recovery code.\n\n' +
          'If this wasn’t you, someone may have access to your email. Secure it, then use "Forgot your password?" ' +
          'with your recovery code: that keeps your backups and logs out everyone else.',
      });
    } catch (error) {
      console.error('An email couldn’t be sent:', error);
    }
  }

  // A server in use may not sleep (and restart) for weeks, so requests also give the cleanup a chance to run.
  if (afterRequest) {
    app.use('*', async (_c, next) => {
      await next();
      afterRequest();
    });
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

  /** A login or other use of the account: cancels a notice that it went unused (see cleanup.ts). */
  function noteUse(ownerId: string) {
    return recordUse(pool, ownerId, CLEANUP_PERIODS.unusedClearDays, imageStore);
  }

  /** Finds the session of the request's token, or answers 401. Any request with one counts as using the account. */
  const requireSession = createMiddleware<Env>(async (c, next) => {
    const match = /^Bearer (.+)$/i.exec(c.req.header('Authorization') ?? '');
    const token = match?.[1];
    const session = token !== undefined && isToken(token) ? await findSession(pool, token) : undefined;
    if (token === undefined || session === undefined) return errorResponse(c, 401, LOGGED_OUT);
    // Written at most every 10 minutes, unless there is a notice to cancel.
    if (session.useIsStale) await noteUse(session.ownerId);
    c.set('ownerId', session.ownerId);
    c.set('emailVerified', session.emailVerified);
    c.set('backupsDeleteAt', session.backupsDeleteAt);
    c.set('storageGranted', session.storageGranted);
    c.set('token', token);
    await next();
  });
  app.use('/api/accounts/me/*', requireSession);
  app.use('/api/sessions/current', requireSession);
  app.use('/api/campaigns/*', requireSession);

  // Kept in memory: there is one server, and a restart ends what it counts.
  const busyOwners = new Set<string>();
  let transfers = 0;

  /**
   * One change at a time per account. Each waits for the owner's lock while
   * holding a database connection, so without this one account could use up all of them.
   */
  const oneAtATime = createMiddleware<Env>(async (c, next) => {
    const { ownerId } = c.var;
    if (busyOwners.has(ownerId)) return errorResponse(c, 429, ANOTHER_REQUEST);
    busyOwners.add(ownerId);
    try {
      await next();
    } finally {
      busyOwners.delete(ownerId);
    }
  });

  /** Before the body is read, so refused uploads take up no memory. */
  const limitTransfers = createMiddleware<Env>(async (c, next) => {
    if (transfers >= limits.transfersAtOnce) return errorResponse(c, 429, SERVER_BUSY);
    transfers += 1;
    try {
      await next();
    } finally {
      transfers -= 1;
    }
  });

  /**
   * Whether the account may back up, before the body is read. The owner's lock
   * decides for locked backups (see requireUnlocked in db.ts); this only saves
   * reading an upload that will be refused.
   */
  const requireCanUpload = createMiddleware<Env>(async (c, next) => {
    if (!c.var.emailVerified) {
      return errorResponse(
        c,
        403,
        'Confirm your email first: open the link we emailed you (check your spam folder too).',
      );
    }
    if (c.var.backupsDeleteAt) return errorResponse(c, 423, new BackupsLockedError(c.var.backupsDeleteAt).message);
    // A slot is never taken back, so this needn't be checked again under the owner's lock. (A paid account needs
    // none; if its paid time ends during the upload, the upload still goes through.)
    if (!c.var.storageGranted) {
      await grantFreeSlots(pool, limits.freeSlots); // in case one is free; usually none is
      if (!(await hasStorage(pool, c.var.ownerId))) return errorResponse(c, 403, WAITING_FOR_SLOT);
    }
    await next();
  });

  app.get('/api/health', (c) => c.json({ ok: true }));

  // Read by the sign-up form, so it can say before anyone fills it in that a new account would wait for a slot.
  app.get('/api/status', async (c) =>
    c.json({ slotsLeft: await countSlotsLeft(pool, limits.freeSlots), quotaBytes: limits.ownerQuotaBytes }),
  );

  // --- Signing up and logging in -------------------------------------------

  app.post('/api/accounts', async (c) => {
    const form = await readForm(c);
    const username = readString(form, 'username', 'username').trim();
    const email = readString(form, 'email', 'email').trim();
    const problem = usernameProblem(username) ?? emailProblem(email);
    if (problem) return errorResponse(c, 400, problem);
    const settings = readPasswordSettings(form);
    const dataKey = readNewDataKey(form);
    if (!tryMakeAccount()) return errorResponse(c, 429, TOO_MANY_SIGNUPS);

    let ownerId: string;
    try {
      ownerId = await createAccount(pool, { username, email, ...settings, ...dataKey });
    } catch (error) {
      if (error instanceof AccountTakenError) return errorResponse(c, 409, error.message);
      throw error;
    }
    // If the email can't be sent now, the app says so and offers to send it again.
    const emailSent = await sendVerification(ownerId, username, email);
    const token = await createSession(pool, ownerId);
    return c.json({ token, account: await accountView(ownerId), emailSent }, 201);
  });

  app.post('/api/sessions/salt', async (c) => {
    const login = readString(await readForm(c), 'login', 'username or email').trim();
    const candidate = await findAccountForLogin(pool, login);
    return c.json({
      kdfSalt: candidate?.kdfSalt ?? saltForUnknownLogin(login),
      kdfIterations: candidate?.kdfIterations ?? DEFAULT_KDF_ITERATIONS,
    });
  });

  app.post('/api/sessions', async (c) => {
    const form = await readForm(c);
    const login = readString(form, 'login', 'username or email').trim();
    const loginSecret = readSecret(form, 'loginSecret');
    const failureKey = login.toLowerCase();
    if (loginFailures.isBlocked(failureKey)) {
      return errorResponse(c, 429, 'Too many wrong passwords. Wait 15 minutes and try again.');
    }

    const candidate = await findAccountForLogin(pool, login);
    if (!candidate || !clientSecretMatches(loginSecret, candidate.loginHash)) {
      loginFailures.record(failureKey);
      return errorResponse(c, 401, WRONG_LOGIN);
    }
    loginFailures.clear(failureKey);
    await noteUse(candidate.ownerId);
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

  /** Answers 403 unless the form's `key` is the account's login secret. */
  async function checkPassword(c: Context<Env>, form: Record<string, unknown>, key: string) {
    const matches = await loginSecretMatches(pool, c.var.ownerId, readSecret(form, key));
    return matches ? undefined : errorResponse(c, 403, WRONG_PASSWORD);
  }

  app.delete('/api/accounts/me', oneAtATime, async (c) => {
    const form = await readForm(c);
    const refused = await checkPassword(c, form, 'loginSecret');
    if (refused) return refused;
    await deleteOwner(pool, c.var.ownerId, imageStore);
    // Its slot is free: the account that has waited longest gets it.
    await grantFreeSlots(pool, limits.freeSlots);
    return c.body(null, 204);
  });

  app.post('/api/accounts/me/password', async (c) => {
    const form = await readForm(c);
    const refused = await checkPassword(c, form, 'currentLoginSecret');
    if (refused) return refused;
    const wrappedDataKey = form.wrappedDataKey === undefined ? null : readWrappedKey(form, 'wrappedDataKey');
    await changePassword(pool, c.var.ownerId, readPasswordSettings(form), wrappedDataKey, c.var.token);
    return c.body(null, 204);
  });

  app.post('/api/accounts/me/data-key', async (c) => {
    const form = await readForm(c);
    // The app wraps the new key with this password, so a mistyped one would lock the owner out of later backups.
    const refused = await checkPassword(c, form, 'loginSecret');
    if (refused) return refused;
    await purgeDueBackups(pool, imageStore, c.var.ownerId);
    await setNewDataKey(pool, c.var.ownerId, readNewDataKey(form));
    return c.body(null, 204);
  });

  app.post('/api/accounts/me/recovery-key', async (c) => {
    const recoveryProof = readSecret(await readForm(c), 'recoveryProof');
    await purgeDueBackups(pool, imageStore, c.var.ownerId);
    return c.json(await getRecoveryWrappedKey(pool, c.var.ownerId, recoveryProof));
  });

  app.post('/api/accounts/me/recover', async (c) => {
    const form = await readForm(c);
    const refused = await checkPassword(c, form, 'loginSecret');
    if (refused) return refused;
    // The newest key wrapped again for the password, or an old key wrapped by the newest: which one the proof
    // opens decides which is needed.
    const keys = {
      wrappedDataKey: form.wrappedDataKey === undefined ? undefined : readWrappedKey(form, 'wrappedDataKey'),
      oldWrappedDataKey: form.oldWrappedDataKey === undefined ? undefined : readWrappedKey(form, 'oldWrappedDataKey'),
    };
    if (keys.wrappedDataKey === undefined && keys.oldWrappedDataKey === undefined) throw new BadRequest(UNREADABLE);
    await purgeDueBackups(pool, imageStore, c.var.ownerId);
    await cancelBackupDeletion(pool, c.var.ownerId, readSecret(form, 'recoveryProof'), keys, c.var.token);
    return c.body(null, 204);
  });

  app.post('/api/accounts/me/recovery-code', async (c) => {
    const form = await readForm(c);
    const refused = await checkPassword(c, form, 'loginSecret');
    if (refused) return refused;
    await replaceRecoveryCode(
      pool,
      c.var.ownerId,
      readSecret(form, 'recoveryProof'),
      readWrappedKey(form, 'recoveryWrappedDataKey'),
    );
    return c.body(null, 204);
  });

  app.post('/api/accounts/me/verification', async (c) => {
    const account = await getAccount(pool, c.var.ownerId, CLEANUP_PERIODS.emptyDeleteDays);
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
    await grantFreeSlots(pool, limits.freeSlots);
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
          'Have your recovery code ready: it’s what keeps your online backups. ' +
          'The link works for an hour. If it wasn’t you, ignore this email: your password hasn’t changed.',
      }));
    }
    // The same answer whether or not there is an account, so this doesn't tell who has one.
    return c.body(null, 202);
  });

  /** The account a reset link is for, or undefined if the link doesn't work. Runs anything due first. */
  async function resetLinkOwner(token: string): Promise<string | undefined> {
    const ownerId = isToken(token) ? await findEmailToken(pool, token, 'reset') : undefined;
    if (ownerId) await purgeDueBackups(pool, imageStore, ownerId);
    return ownerId;
  }

  app.post('/api/password-resets/recovery-key', async (c) => {
    const form = await readForm(c);
    const ownerId = await resetLinkOwner(readString(form, 'token', 'link'));
    if (!ownerId) return errorResponse(c, 400, BAD_LINK);
    const recoveryProof = readSecret(form, 'recoveryProof');
    return c.json(await getRecoveryWrappedKey(pool, ownerId, recoveryProof));
  });

  app.post('/api/password-resets/complete', async (c) => {
    const form = await readForm(c);
    const token = readString(form, 'token', 'link');
    const settings = readPasswordSettings(form);
    const keys: ResetKeys =
      form.giveUpBackups === true
        ? { kind: 'giveUp' }
        : {
            kind: 'recovery',
            recoveryProof: readSecret(form, 'recoveryProof'),
            wrappedDataKey: readWrappedKey(form, 'wrappedDataKey'),
          };
    const ownerId = await resetLinkOwner(token);
    if (!ownerId) return errorResponse(c, 400, BAD_LINK);

    const result = await completePasswordReset(pool, token, ownerId, settings, keys, BACKUP_DELETE_DELAY_DAYS);
    if (!result) return errorResponse(c, 400, BAD_LINK);
    await noteUse(ownerId);
    // The reset confirms the email if it wasn't yet, which may give the account a slot.
    await grantFreeSlots(pool, limits.freeSlots);
    const sessionToken = await createSession(pool, ownerId);
    const account = await accountView(ownerId);
    if (!account) return errorResponse(c, 400, BAD_LINK);

    loginFailures.clear(account.username.toLowerCase());
    loginFailures.clear(account.email.toLowerCase());
    if (result.backupsDeleteAt) {
      await sendDeletionNotice(account.username, account.email, result.backupsDeleteAt, account.paid);
    }
    return c.json({ token: sessionToken, account });
  });

  // --- Backups ---------------------------------------------------------------

  app.get('/api/campaigns', async (c) => c.json(await listCampaigns(pool, c.var.ownerId)));

  app.get('/api/campaigns/:id', oneAtATime, limitTransfers, async (c) => {
    const id = c.req.param('id');
    const backup = isUuid(id) ? await getCampaignBackup(pool, c.var.ownerId, id, imageStore) : undefined;
    if (!backup) return errorResponse(c, 404, NO_BACKUP);
    return c.body(backupToZip(backup), 200, { 'Content-Type': 'application/zip' });
  });

  app.put(
    '/api/campaigns/:id',
    requireCanUpload,
    oneAtATime,
    limitTransfers,
    bodyLimit({
      maxSize: MAX_UPLOAD_BYTES,
      onError: (c) =>
        errorResponse(
          c,
          413,
          'This campaign is too large to back up (the limit is 50 MB for now. it will probably increase).',
        ),
    }),
    async (c) => {
      const bytes = new Uint8Array(await c.req.arrayBuffer());
      let backup;
      try {
        backup = backupFromZip(bytes);
        checkEncrypted(backup);
      } catch (error) {
        if (error instanceof BackupTooLargeError) return errorResponse(c, 413, error.message);
        if (error instanceof BackupFormatError) return errorResponse(c, 400, error.message);
        throw error;
      }
      const id = c.req.param('id');
      if (backup.campaign.id !== id)
        return errorResponse(
          c,
          400,
          'This backup is of a different campaign. If this happened on accident, it’s kind of a big deal, please let the dev know.',
        );
      // Which data key the app used. An older app doesn't say, and always uses the newest.
      const generation = c.req.query('keyGeneration');
      if (generation !== undefined && !/^[1-9][0-9]{0,8}$/.test(generation)) return errorResponse(c, 400, UNREADABLE);

      try {
        await saveCampaignBackup(
          pool,
          c.var.ownerId,
          backup,
          storedBytes(backup),
          limits,
          imageStore,
          generation === undefined ? undefined : Number(generation),
        );
      } catch (error) {
        if (error instanceof QuotaExceededError) return errorResponse(c, 413, error.message);
        if (error instanceof ServerFullError) return errorResponse(c, 507, error.message);
        if (error instanceof RecordsTakenError) return errorResponse(c, 409, error.message);
        throw error; // a BackupsLockedError, OldBackupsLockedError, or KeyStateError is answered below
      }
      return c.json(await getCampaignSummary(pool, c.var.ownerId, id));
    },
  );

  app.delete('/api/campaigns/:id', oneAtATime, async (c) => {
    const id = c.req.param('id');
    const deleted = isUuid(id) && (await deleteCampaign(pool, c.var.ownerId, id, imageStore));
    if (!deleted) return errorResponse(c, 404, NO_BACKUP);
    return c.body(null, 204);
  });

  app.notFound((c) => errorResponse(c, 404, 'Not found.'));
  app.onError((error, c) => {
    // Some of Hono's middleware reports a bad request by throwing its response.
    if (error instanceof HTTPException) return error.getResponse();
    if (error instanceof BadRequest) return errorResponse(c, 400, error.message);
    if (error instanceof BackupsLockedError) return errorResponse(c, 423, error.message);
    if (error instanceof OldBackupsLockedError) return errorResponse(c, 423, error.message);
    if (error instanceof KeyStateError) return errorResponse(c, 409, error.message);
    if (error instanceof WrongRecoveryCodeError) return errorResponse(c, 403, error.message);
    console.error(error);
    return errorResponse(c, 500, 'Something went wrong on the server. Nothing was changed.');
  });

  return app;
}
