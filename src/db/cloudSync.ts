// Online backup: copies of whole campaigns kept on the AC Notes server
// (server/ in this repo). This browser's database stays the working copy.
// Nothing here runs by itself: every request is made because the user pressed
// a button, and the app works the same without a server.
//
// Backups belong to an account. Signing up or logging in gives this browser a
// session token, which it keeps (see cloudSettings.ts) and sends with each
// request. Logging in on another computer brings the backups there. An
// account's email must be confirmed (with the emailed link) before it can
// back up. The server has a fixed number of free spots with online storage;
// an account made when they are all taken waits in line, and can't back up
// until it gets one (storageGranted).
//
// Backups are end-to-end encrypted (src/lib/encryption.ts). The password and
// recovery code never leave this browser, only values derived from them that
// can't open anything. The account's data key, which encrypts the backups, is
// kept on the server wrapped once for each of them, and in this browser in a
// form that can't be read out (dataKeyStore.ts).
//
// A forgotten password can be reset by email, but email can't open backups. With
// the recovery code, they carry on as before. Without it, they are locked, and
// deleted after a wait unless the code turns up. A paid account instead gets a
// new data key and recovery code at once, and only the backups made with the
// old key wait for the old code. Each online backup names the key it was made
// with (keyGeneration); this browser keeps the newest, and unwraps an old one
// the account still holds when a backup needs it. Uploads always use the newest.
//
// The wire format is the backup zip from backup.ts, with what the user wrote
// encrypted (backupEncryption.ts). Backing up encrypts the campaign and
// uploads it; restoring reads the download with backupFromZip(), decrypts it,
// and imports it with importCampaign(), like importing a file.

import { passwordProblem } from '../lib/accountRules';
import { estimateBackupSize as estimateSize, type BackupSize } from '../lib/backupSize';
import { loadSession, saveBackupTime, saveSession, syncServerUrl, type BackupState } from '../lib/cloudSettings';
import {
  createDataKey,
  DecryptionError,
  deriveAccountSecrets,
  deriveRecoverySecrets,
  KDF_ITERATIONS,
  KdfSettingsError,
  newKdfSalt,
  rewrapDataKey,
  unwrapDataKey,
  unwrapOldDataKey,
  wrapOldDataKey,
  type AccountSecrets,
} from '../lib/encryption';
import { generateRecoveryCode, normalizeRecoveryCode } from '../lib/recoveryCode';
import {
  backupFromZip,
  backupToZip,
  BackupError,
  importCampaign,
  readCampaignBackup,
  type CampaignBackup,
} from './backup';
import { decryptBackup, decryptCampaignName, encryptBackup } from './backupEncryption';
import { forgetDataKey, loadDataKey, loadKeptDataKey, saveDataKey, type KeptDataKey } from './dataKeyStore';
import type { Campaign } from './schema';

/** A campaign stored on the server, as the server lists it (with its name decrypted). */
export interface CloudCampaign {
  id: string;
  name: string;
  /** When the backup was made in the app (ISO 8601), if known. */
  exportedAt: string | null;
  /** When it reached the server (ISO 8601). */
  updatedAt: string;
  /** Bytes it takes up on the server, unzipped. */
  sizeBytes: number;
  noteCount: number;
  mapCount: number;
  /** Which of the account's data keys it was made with. Missing from an older server: the newest. */
  keyGeneration?: number;
  /**
   * When it will be deleted, if it is locked (ISO 8601): its key opens only with a recovery code now, so it can't
   * be restored, replaced, or deleted until then. Null if it isn't locked.
   */
  lockedUntil: string | null;
}

/** The logged-in account, as the server describes it. */
export interface CloudAccount {
  username: string;
  email: string;
  /** Whether the confirmation link was opened. Backing up needs it. */
  emailVerified: boolean;
  /** When the account was made (ISO 8601). */
  createdAt: string;
  /** Bytes the account's backups take up together. */
  usedBytes: number;
  /** Most bytes the account's backups may take up. */
  quotaBytes: number;
  /** Of usedBytes, the records alone (everything but images). Missing from an older server. */
  usedRecordBytes?: number;
  /** Most bytes the records alone may take up ("too much text"). Missing from an older server. */
  recordsQuotaBytes?: number;
  campaignCount: number;
  backupState: BackupState;
  /** When locked backups will be deleted (ISO 8601). */
  backupsDeleteAt: string | null;
  /** Whether the account has online storage, or waits in line for a free spot. Backing up needs it. */
  storageGranted: boolean;
  /**
   * When this free account will be removed for having no online backups (ISO 8601), or null while it has some.
   * Missing from an older server.
   */
  accountDeleteAt?: string | null;
  /** The newest data key's number. Backups are made with it. */
  keyGeneration: number;
  /**
   * When the backups made with an old key, which only its old recovery code opens, will be deleted (ISO 8601).
   * A paid account backs up with its new key meanwhile.
   */
  oldBackupsDeleteAt: string | null;
  /** Whether the account is paid for. A paid account needs no free spot, and gets a new key at once after a reset. */
  paid: boolean;
  /** Until when it is paid for (ISO 8601), if it ever was. */
  paidUntil: string | null;
}

/** What the server says about itself, before signing up. */
export interface ServerStatus {
  /** How many more accounts get online storage right away. 0 means new accounts wait for a spot. */
  slotsLeft: number;
  /** Most bytes a free account's backups may take up. */
  quotaBytes: number;
}

/** What the server answers about an account: all of that, and its data keys in encrypted form. */
interface AccountAnswer extends CloudAccount {
  wrappedDataKey: string | null;
  /** The old key, wrapped by the newest, if the account holds one that its old code opened. */
  oldWrappedDataKey: string | null;
}

/** A login, with the recovery code if it made a new one. That is the only time the code can be shown. */
export interface LoginResult {
  account: CloudAccount;
  recoveryCode?: string;
}

/** Shown when a campaign's name on the server can't be decrypted. */
export const UNREADABLE_NAME = 'Can’t be opened right now';

const UNREADABLE_ANSWER = 'The backup server’s answer couldn’t be read.';
const LOGGED_OUT = 'You’ve been logged out. Log in again.';
const WRONG_PASSWORD = 'That password isn’t right.';
const WRONG_RECOVERY_CODE = 'That recovery code isn’t right.';
const NEEDS_OLD_CODE =
  'This online backup was made with your old key, before your password was reset without the recovery code. ' +
  'Enter your old recovery code first to open it.';
/** Shown if the server's copy of the key doesn't open with what should open it. */
const DAMAGED_KEY =
  'Your online backups can’t be opened with this password. They may have been changed on the server. Nothing was changed here.';

/** A problem talking to the server. The message is written for the user. */
export class CloudSyncError extends Error {
  name = 'CloudSyncError';
}

/**
 * How long to wait for an answer. The server's free hosting goes to sleep when
 * unused, and the first request after that can take about a minute.
 */
const TIMEOUT_MS = 90_000;

/** Why the server refused a request, from its { error } answer if it sent one. */
async function refusal(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string') {
      return body.error;
    }
  } catch {
    // Not JSON, e.g. an error page from the hosting service while it deploys.
  }
  if (response.status === 401) return LOGGED_OUT;
  return `The backup server couldn’t do that (error ${response.status}). Try again in a minute.`;
}

interface SendOptions {
  method?: string;
  /** Sent as JSON. */
  json?: unknown;
  /** Sent as a zip file. */
  zip?: Uint8Array<ArrayBuffer>;
  /** Whether to send this browser's session token (and need one). */
  loggedIn?: boolean;
}

/**
 * Sends a request to the server. Throws a CloudSyncError unless it succeeds.
 * If the server says the session is unknown (it was logged out elsewhere, or
 * ran out), this browser forgets it, so the app shows the login form again.
 */
async function send(
  path: string,
  { method = 'GET', json, zip, loggedIn = false }: SendOptions = {},
): Promise<Response> {
  const baseUrl = syncServerUrl();
  if (!baseUrl) throw new CloudSyncError('Online backup isn’t available in this copy of the app.');

  const headers = new Headers();
  const session = loggedIn ? loadSession() : undefined;
  if (loggedIn) {
    if (!session) throw new CloudSyncError('Log in first.');
    headers.set('Authorization', `Bearer ${session.token}`);
  }
  let body: BodyInit | undefined;
  if (json !== undefined) {
    headers.set('Content-Type', 'application/json');
    body = JSON.stringify(json);
  } else if (zip !== undefined) {
    headers.set('Content-Type', 'application/zip');
    body = zip;
  }

  let response: Response;
  try {
    response = await fetch(baseUrl + path, { method, headers, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      throw new CloudSyncError('The backup server didn’t answer in time. Try again in a minute.');
    }
    throw new CloudSyncError('Couldn’t connect. Check your internet connection and try again.');
  }
  if (!response.ok) {
    // Only forget the session the request was sent with, not one a login made since.
    if (response.status === 401 && session && loadSession()?.token === session.token) await forgetLogin();
    throw new CloudSyncError(await refusal(response));
  }
  return response;
}

function campaignPath(campaignId: string): string {
  return `/api/campaigns/${encodeURIComponent(campaignId)}`;
}

async function forgetLogin(): Promise<void> {
  saveSession(undefined);
  await forgetDataKey();
}

/** The account's public part, without its data keys. */
function publicAccount({
  wrappedDataKey: _wrappedDataKey,
  oldWrappedDataKey: _oldWrappedDataKey,
  ...account
}: AccountAnswer): CloudAccount {
  return account;
}

function requirePassword(password: string, username = ''): void {
  const problem = passwordProblem(password, username);
  if (problem) throw new CloudSyncError(problem);
}

/** What the password gives for `login`, with the salt the server keeps for that account. */
async function secretsFor(login: string, password: string): Promise<AccountSecrets> {
  const response = await send('/api/sessions/salt', { method: 'POST', json: { login } });
  const { kdfSalt, kdfIterations } = (await response.json()) as { kdfSalt: unknown; kdfIterations: unknown };
  if (typeof kdfSalt !== 'string' || typeof kdfIterations !== 'number') throw new CloudSyncError(UNREADABLE_ANSWER);
  try {
    return await deriveAccountSecrets(password, kdfSalt, kdfIterations);
  } catch (error) {
    if (!(error instanceof KdfSettingsError)) throw error;
    // A server asking for these could be trying to make the password easier to guess.
    throw new CloudSyncError('The backup server asked for unsafe password settings, so nothing was sent.');
  }
}

/** What a new password gives, and what to tell the server about it. */
async function newPasswordSecrets(password: string) {
  const kdfSalt = newKdfSalt();
  const secrets = await deriveAccountSecrets(password, kdfSalt, KDF_ITERATIONS);
  return { secrets, settings: { loginSecret: secrets.loginSecret, kdfSalt, kdfIterations: KDF_ITERATIONS } };
}

/** A new recovery code with a new data key, and what to tell the server about them. */
async function newDataKeyFor(wrapKey: CryptoKey) {
  const recoveryCode = generateRecoveryCode();
  const recovery = await deriveRecoverySecrets(recoveryCode);
  const { dataKey, wrappedDataKey, recoveryWrappedDataKey } = await createDataKey(wrapKey, recovery.wrapKey);
  return {
    recoveryCode,
    dataKey,
    form: { wrappedDataKey, recoveryProof: recovery.recoveryProof, recoveryWrappedDataKey },
  };
}

/** A count of bytes the server may leave out: kept only if it is one. */
function optionalBytes(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/** A string the server may leave out, or null. */
function optionalString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/**
 * An account as the server sent it. An older server doesn't send
 * storageGranted (every account had storage then), nor the records quota
 * (then the app leaves that check to the server), nor anything about keys
 * other than the one or being paid (then it has key 1, and isn't).
 */
function readAccount(account: AccountAnswer): AccountAnswer {
  const { usedRecordBytes, recordsQuotaBytes, ...rest } = account;
  const records = {
    usedRecordBytes: optionalBytes(usedRecordBytes),
    recordsQuotaBytes: optionalBytes(recordsQuotaBytes),
  };
  const generation: unknown = account.keyGeneration;
  return {
    ...rest,
    ...(records.usedRecordBytes !== undefined && records.recordsQuotaBytes !== undefined && records),
    storageGranted: account.storageGranted !== false,
    keyGeneration: typeof generation === 'number' && Number.isInteger(generation) && generation >= 1 ? generation : 1,
    oldWrappedDataKey: optionalString(account.oldWrappedDataKey),
    oldBackupsDeleteAt: optionalString(account.oldBackupsDeleteAt),
    paid: account.paid === true,
    paidUntil: optionalString(account.paidUntil),
  };
}

/** What the server answered about a login, with the shape checked. */
async function readLogin(response: Response): Promise<{ token: string; account: AccountAnswer; emailSent: boolean }> {
  const body: unknown = await response.json();
  if (typeof body !== 'object' || body === null || !('token' in body) || !('account' in body)) {
    throw new CloudSyncError(UNREADABLE_ANSWER);
  }
  const { token, account } = body as { token: string; account: AccountAnswer };
  // Only signing up sends an email; an older server doesn't say whether it went.
  const emailSent = !('emailSent' in body && body.emailSent === false);
  return { token, account: readAccount(account), emailSent };
}

function sessionOf(token: string, account: CloudAccount) {
  const { username, emailVerified, backupState, backupsDeleteAt, oldBackupsDeleteAt, storageGranted } = account;
  return { token, username, emailVerified, backupState, backupsDeleteAt, oldBackupsDeleteAt, storageGranted };
}

/**
 * Whether logging in should make a new data key for the account: it has none,
 * or it is a paid account whose backups are locked and that holds only that
 * one key (the server keeps the locked one as its old key; see setNewDataKey
 * in server/src/db.ts).
 */
function needsNewKey(account: AccountAnswer): boolean {
  if (account.backupState === 'none') return true;
  return (
    account.backupState === 'locked' &&
    account.paid &&
    account.oldBackupsDeleteAt === null &&
    account.oldWrappedDataKey === null
  );
}

/** Remembers what the server last said about this browser's account, unless the browser logged out meanwhile. */
function rememberAccount(token: string, account: CloudAccount): void {
  if (loadSession()?.token === token) saveSession(sessionOf(token, account));
}

/**
 * Makes the login this browser's, with the data key it opens. For an account
 * with no key (`none`), makes one, with the recovery code that goes with it:
 * only here, while the password is at hand. A locked account gets no key,
 * unless it is paid and holds only that key: then it gets a second one, and
 * the locked backups wait for their old code.
 */
async function keepLogin(token: string, account: AccountAnswer, secrets: AccountSecrets): Promise<LoginResult> {
  let dataKey: CryptoKey | undefined;
  if (account.wrappedDataKey !== null) {
    try {
      dataKey = await unwrapDataKey(secrets.wrapKey, account.wrappedDataKey, 'password');
    } catch (error) {
      if (!(error instanceof DecryptionError)) throw error;
      throw new CloudSyncError(DAMAGED_KEY);
    }
  }
  await forgetDataKey();
  saveSession(sessionOf(token, account));
  if (dataKey) await saveDataKey(token, dataKey, account.keyGeneration);
  if (!needsNewKey(account)) return { account: publicAccount(account) };

  const made = await newDataKeyFor(secrets.wrapKey);
  await send('/api/accounts/me/data-key', {
    method: 'POST',
    json: { loginSecret: secrets.loginSecret, ...made.form },
    loggedIn: true,
  });
  // The server numbers the new key, and says how long an old one waits.
  const ready = await fetchAccount();
  await saveDataKey(token, made.dataKey, ready.keyGeneration);
  rememberAccount(token, ready);
  return { account: publicAccount(ready), recoveryCode: made.recoveryCode };
}

/**
 * Makes an account and logs this browser in. Returns the recovery code, which
 * is shown once: nothing keeps it. The server emails a link to confirm the
 * address; `emailSent` is false if it couldn't send it right then.
 */
export async function signUp(form: { username: string; email: string; password: string }) {
  requirePassword(form.password, form.username.trim());
  const { secrets, settings } = await newPasswordSecrets(form.password);
  const made = await newDataKeyFor(secrets.wrapKey);
  const response = await send('/api/accounts', {
    method: 'POST',
    json: { username: form.username, email: form.email, ...settings, ...made.form },
  });
  const { token, account, emailSent } = await readLogin(response);
  await forgetDataKey();
  saveSession(sessionOf(token, account));
  await saveDataKey(token, made.dataKey, account.keyGeneration);
  return { account: publicAccount(account), recoveryCode: made.recoveryCode, emailSent };
}

/** Logs this browser in, with a username or email (`login`) and password. */
export async function logIn(login: string, password: string): Promise<LoginResult> {
  const secrets = await secretsFor(login, password);
  const response = await send('/api/sessions', {
    method: 'POST',
    json: { login, loginSecret: secrets.loginSecret },
  });
  const { token, account } = await readLogin(response);
  return keepLogin(token, account, secrets);
}

/**
 * Logs this browser out. It is forgotten here even if the server can't be
 * reached, so a lost connection never keeps someone logged in on a shared
 * computer; the server forgets an unused session after 90 days.
 */
export async function logOut(): Promise<void> {
  try {
    await send('/api/sessions/current', { method: 'DELETE', loggedIn: true });
  } catch {
    // Logged out here all the same.
  } finally {
    await forgetLogin();
  }
}

async function fetchAccount(): Promise<AccountAnswer> {
  const response = await send('/api/accounts/me', { loggedIn: true });
  return readAccount((await response.json()) as AccountAnswer);
}

/**
 * Whether the server has free spots left, and how much a free account holds,
 * or undefined if that can't be learned (offline, an older server, any error).
 * Asked when the sign-up form opens. It is only ever a hint, so it never throws.
 */
export async function getServerStatus(): Promise<ServerStatus | undefined> {
  try {
    const response = await send('/api/status');
    const body: unknown = await response.json();
    if (
      typeof body === 'object' &&
      body !== null &&
      'slotsLeft' in body &&
      'quotaBytes' in body &&
      typeof body.slotsLeft === 'number' &&
      typeof body.quotaBytes === 'number'
    ) {
      return { slotsLeft: body.slotsLeft, quotaBytes: body.quotaBytes };
    }
  } catch {
    // Signing up works without it.
  }
  return undefined;
}

/** The logged-in account, or undefined (and no request) if this browser isn't logged in. */
export async function getAccount(): Promise<CloudAccount | undefined> {
  const session = loadSession();
  if (!session) return undefined;
  const account = publicAccount(await fetchAccount());
  rememberAccount(session.token, account);
  // Backups that ran out of time were deleted, and what opened them with them.
  if (account.backupState === 'none') await forgetDataKey();
  return account;
}

/** Whether this browser has the key that opens the account's backups. */
export async function isUnlocked(): Promise<boolean> {
  const session = loadSession();
  return session !== undefined && (await loadDataKey(session.token)) !== undefined;
}

/**
 * Gets the data key back with the password, if this browser lost it. For an
 * account with no key, makes one, like logging in does.
 */
export async function unlock(password: string): Promise<LoginResult> {
  const session = loadSession();
  if (!session) throw new CloudSyncError('Log in first.');
  const secrets = await secretsFor(session.username, password);
  const account = await fetchAccount();
  if (account.wrappedDataKey !== null) {
    try {
      await unwrapDataKey(secrets.wrapKey, account.wrappedDataKey, 'password');
    } catch (error) {
      if (!(error instanceof DecryptionError)) throw error;
      throw new CloudSyncError(WRONG_PASSWORD);
    }
  }
  return keepLogin(session.token, account, secrets);
}

/** The newest data key, with its number, which backing up and restoring need. */
async function requireDataKey(): Promise<KeptDataKey> {
  const session = loadSession();
  if (!session) throw new CloudSyncError('Log in first.');
  const kept = await loadKeptDataKey(session.token);
  if (!kept) throw new CloudSyncError('Enter your password first, to unlock your online backups in this browser.');
  return kept;
}

/**
 * The account's old data key `generation`, unwrapped with the newest key
 * `kept`, or undefined if the account doesn't hold it open (it waits for its
 * old code, it is gone, or it doesn't open).
 */
async function openOldKey(kept: KeptDataKey, generation: number): Promise<CryptoKey | undefined> {
  const account = await fetchAccount();
  if (account.oldWrappedDataKey === null || account.keyGeneration !== kept.generation) return undefined;
  if (generation !== kept.generation - 1) return undefined;
  try {
    return await unwrapOldDataKey(kept.key, account.oldWrappedDataKey, generation);
  } catch (error) {
    if (error instanceof DecryptionError) return undefined;
    throw error;
  }
}

/**
 * Changes the password. The data key stays the same, wrapped again for the new
 * password, so backups aren't touched. Other browsers logged in to the account
 * are logged out; this one stays.
 */
export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  const session = loadSession();
  if (!session) throw new CloudSyncError('Log in first.');
  requirePassword(newPassword, session.username);
  const current = await secretsFor(session.username, currentPassword);
  const { wrappedDataKey } = await fetchAccount();
  const { secrets, settings } = await newPasswordSecrets(newPassword);
  let rewrapped: string | undefined;
  if (wrappedDataKey !== null) {
    try {
      rewrapped = await rewrapDataKey(
        wrappedDataKey,
        { wrapKey: current.wrapKey, wrap: 'password' },
        { wrapKey: secrets.wrapKey, wrap: 'password' },
      );
    } catch (error) {
      if (!(error instanceof DecryptionError)) throw error;
      throw new CloudSyncError(WRONG_PASSWORD);
    }
  }
  await send('/api/accounts/me/password', {
    method: 'POST',
    json: { currentLoginSecret: current.loginSecret, ...settings, wrappedDataKey: rewrapped },
    loggedIn: true,
  });
}

/** Emails the confirmation link again. */
export async function resendVerification(): Promise<void> {
  await send('/api/accounts/me/verification', { method: 'POST', loggedIn: true });
}

/** Confirms an email with the token from the emailed link. Works without being logged in. */
export async function verifyEmail(token: string): Promise<void> {
  await send('/api/email-verifications', { method: 'POST', json: { token } });
}

/** Asks for a password reset link. The server answers the same whether or not the email has an account. */
export async function requestPasswordReset(email: string): Promise<void> {
  await send('/api/password-resets', { method: 'POST', json: { email } });
}

/** What a recovery code gives. Throws a CloudSyncError if it isn't a code at all. */
async function recoverySecretsOf(recoveryCode: string) {
  if (normalizeRecoveryCode(recoveryCode) === undefined) {
    throw new CloudSyncError('That doesn’t look like a recovery code. Did you copy the right thing?');
  }
  return deriveRecoverySecrets(recoveryCode);
}

/** The server's copy of the data key for the recovery code, wrapped again for `wrapKey`. */
async function rewrapFromRecovery(
  recoveryWrappedDataKey: string,
  recoveryWrapKey: CryptoKey,
  wrapKey: CryptoKey,
): Promise<string> {
  try {
    return await rewrapDataKey(
      recoveryWrappedDataKey,
      { wrapKey: recoveryWrapKey, wrap: 'recovery' },
      { wrapKey, wrap: 'password' },
    );
  } catch (error) {
    if (!(error instanceof DecryptionError)) throw error;
    throw new CloudSyncError(WRONG_RECOVERY_CODE);
  }
}

/** A key the server gave for a recovery code, and whether it is an old key (an older server never says so). */
async function readRecoveryWrappedKey(
  response: Response,
): Promise<{ recoveryWrappedDataKey: string; oldKey: boolean }> {
  const { recoveryWrappedDataKey, oldKey } = (await response.json()) as {
    recoveryWrappedDataKey: unknown;
    oldKey: unknown;
  };
  if (typeof recoveryWrappedDataKey !== 'string') throw new CloudSyncError(UNREADABLE_ANSWER);
  return { recoveryWrappedDataKey, oldKey: oldKey === true };
}

/**
 * Sets a new password with the token from the emailed link and the recovery
 * code, and logs this browser in. The backups carry on as before, and if they
 * were waiting to be deleted, they no longer are.
 */
export async function resetPasswordWithCode(
  token: string,
  recoveryCode: string,
  newPassword: string,
): Promise<LoginResult> {
  requirePassword(newPassword);
  const recovery = await recoverySecretsOf(recoveryCode);
  const response = await send('/api/password-resets/recovery-key', {
    method: 'POST',
    json: { token, recoveryProof: recovery.recoveryProof },
  });
  const recoveryWrapped = await readRecoveryWrappedKey(response);
  if (recoveryWrapped.oldKey) {
    // It opens only the old key, so a new password with it would lose the newest key's backups.
    throw new CloudSyncError(
      'That’s your old recovery code, from before your password was last reset without one. Use your newest ' +
        'recovery code here. The old one can still keep your older backups: log in, then enter it under Online backup.',
    );
  }
  const { secrets, settings } = await newPasswordSecrets(newPassword);
  const wrappedDataKey = await rewrapFromRecovery(
    recoveryWrapped.recoveryWrappedDataKey,
    recovery.wrapKey,
    secrets.wrapKey,
  );
  const done = await send('/api/password-resets/complete', {
    method: 'POST',
    json: { token, ...settings, recoveryProof: recovery.recoveryProof, wrappedDataKey },
  });
  const login = await readLogin(done);
  return keepLogin(login.token, login.account, secrets);
}

/**
 * Sets a new password with the token from the emailed link, without the
 * recovery code, and logs this browser in. An account with backups is locked:
 * they can't be opened, and they are deleted after a wait unless the code turns
 * up (see cancelBackupDeletion). An account without any starts over, with a new
 * recovery code.
 */
export async function resetPasswordWithoutCode(token: string, newPassword: string): Promise<LoginResult> {
  requirePassword(newPassword);
  const { secrets, settings } = await newPasswordSecrets(newPassword);
  const response = await send('/api/password-resets/complete', {
    method: 'POST',
    json: { token, ...settings, giveUpBackups: true },
  });
  const login = await readLogin(response);
  return keepLogin(login.token, login.account, secrets);
}

/**
 * Keeps backups that are waiting to be deleted, with the recovery code and the
 * current password, and unlocks them in this browser. Other browsers are logged out.
 *
 * The code says which: the newest key's code keeps the newest key's backups,
 * and an old key's code keeps the old key's. The old key is then wrapped by
 * the newest and kept beside it, so both keys open their own backups from now
 * on, and the old code is no longer needed. That needs the newest key open.
 */
export async function cancelBackupDeletion(recoveryCode: string, password: string): Promise<CloudAccount> {
  const session = loadSession();
  if (!session) throw new CloudSyncError('Log in first.');
  const recovery = await recoverySecretsOf(recoveryCode);
  const secrets = await secretsFor(session.username, password);
  const response = await send('/api/accounts/me/recovery-key', {
    method: 'POST',
    json: { recoveryProof: recovery.recoveryProof },
    loggedIn: true,
  });
  const opened = await readRecoveryWrappedKey(response);
  const account = await fetchAccount();

  if (!opened.oldKey) {
    if (account.backupState !== 'locked') {
      throw new CloudSyncError(
        'That’s your current recovery code. The locked backups need the one you had before your password was reset.',
      );
    }
    const wrappedDataKey = await rewrapFromRecovery(opened.recoveryWrappedDataKey, recovery.wrapKey, secrets.wrapKey);
    await send('/api/accounts/me/recover', {
      method: 'POST',
      json: { loginSecret: secrets.loginSecret, recoveryProof: recovery.recoveryProof, wrappedDataKey },
      loggedIn: true,
    });
    const dataKey = await unwrapDataKey(secrets.wrapKey, wrappedDataKey, 'password');
    await saveDataKey(session.token, dataKey, account.keyGeneration);
  } else {
    if (account.wrappedDataKey === null) {
      throw new CloudSyncError(
        'Your newest backups are locked too. Enter your newest recovery code first, then this one.',
      );
    }
    let newestKey: CryptoKey;
    try {
      newestKey = await unwrapDataKey(secrets.wrapKey, account.wrappedDataKey, 'password');
    } catch (error) {
      if (!(error instanceof DecryptionError)) throw error;
      throw new CloudSyncError(WRONG_PASSWORD);
    }
    let oldWrappedDataKey: string;
    try {
      oldWrappedDataKey = await wrapOldDataKey(
        newestKey,
        opened.recoveryWrappedDataKey,
        recovery.wrapKey,
        account.keyGeneration - 1,
      );
    } catch (error) {
      if (!(error instanceof DecryptionError)) throw error;
      throw new CloudSyncError(WRONG_RECOVERY_CODE);
    }
    await send('/api/accounts/me/recover', {
      method: 'POST',
      json: { loginSecret: secrets.loginSecret, recoveryProof: recovery.recoveryProof, oldWrappedDataKey },
      loggedIn: true,
    });
    await saveDataKey(session.token, newestKey, account.keyGeneration);
  }
  const after = publicAccount(await fetchAccount());
  rememberAccount(session.token, after);
  return after;
}

/**
 * Makes a new recovery code, and returns it to show once. The old one stops
 * working. Needs the password, since this browser can't read its copy of the
 * data key out.
 */
export async function makeNewRecoveryCode(password: string): Promise<string> {
  const session = loadSession();
  if (!session) throw new CloudSyncError('Log in first.');
  const secrets = await secretsFor(session.username, password);
  const { wrappedDataKey } = await fetchAccount();
  if (wrappedDataKey === null) throw new CloudSyncError('Your online backups have to be unlocked first.');
  const recoveryCode = generateRecoveryCode();
  const recovery = await deriveRecoverySecrets(recoveryCode);
  let recoveryWrappedDataKey: string;
  try {
    recoveryWrappedDataKey = await rewrapDataKey(
      wrappedDataKey,
      { wrapKey: secrets.wrapKey, wrap: 'password' },
      { wrapKey: recovery.wrapKey, wrap: 'recovery' },
    );
  } catch (error) {
    if (!(error instanceof DecryptionError)) throw error;
    throw new CloudSyncError(WRONG_PASSWORD);
  }
  await send('/api/accounts/me/recovery-code', {
    method: 'POST',
    json: { loginSecret: secrets.loginSecret, recoveryProof: recovery.recoveryProof, recoveryWrappedDataKey },
    loggedIn: true,
  });
  return recoveryCode;
}

/**
 * Deletes the account with every campaign backed up online, after checking
 * the password. Campaigns in this browser aren't touched.
 */
export async function deleteAccount(password: string): Promise<void> {
  const session = loadSession();
  if (!session) throw new CloudSyncError('Log in first.');
  const { loginSecret } = await secretsFor(session.username, password);
  await send('/api/accounts/me', { method: 'DELETE', json: { loginSecret }, loggedIn: true });
  await forgetLogin();
}

/** About how many bytes the campaign's online backup would take up on the server, in all and in records (see backupSize.ts). */
export async function estimateBackupSize(campaignId: string): Promise<BackupSize> {
  return estimateSize(await readCampaignBackup(campaignId));
}

/** A campaign as the server listed it, with what an older server leaves out filled in. */
function readCloudCampaign(campaign: CloudCampaign): CloudCampaign {
  const { keyGeneration, lockedUntil, ...rest } = campaign;
  return {
    ...rest,
    ...(typeof keyGeneration === 'number' && { keyGeneration }),
    lockedUntil: optionalString(lockedUntil),
  };
}

/**
 * Uploads the campaign, encrypted with the newest data key, replacing its
 * online copy if there is one (one made with an old key moves to the newest).
 * The server refuses it if that copy is locked, saying until when.
 */
export async function pushCampaign(campaignId: string): Promise<CloudCampaign> {
  const { key, generation } = await requireDataKey();
  const backup = await readCampaignBackup(campaignId);
  const zip = await backupToZip(await encryptBackup(backup, key));
  // Names the key, so the server never files the backup under another one.
  const path = `${campaignPath(campaignId)}?keyGeneration=${generation}`;
  const response = await send(path, { method: 'PUT', zip, loggedIn: true });
  const saved = readCloudCampaign((await response.json()) as CloudCampaign);
  saveBackupTime(campaignId, saved.updatedAt);
  // The server knows only the encrypted name.
  return { ...saved, name: backup.campaign.name };
}

/** The campaign's name, decrypted, or UNREADABLE_NAME if it can't be. */
async function readableName(key: CryptoKey | undefined, campaign: CloudCampaign): Promise<string> {
  if (!key) return UNREADABLE_NAME;
  try {
    return await decryptCampaignName(key, campaign.id, campaign.name);
  } catch (error) {
    if (error instanceof BackupError) return UNREADABLE_NAME;
    throw error;
  }
}

/**
 * Every campaign the account has backed up, sorted by name. None (and no
 * request) if not logged in. Each name is decrypted with the key the campaign
 * names: the newest, or an old key the account holds open.
 */
export async function listCloudCampaigns(): Promise<CloudCampaign[]> {
  const session = loadSession();
  if (!session) return [];
  const response = await send('/api/campaigns', { loggedIn: true });
  const list: unknown = await response.json();
  if (!Array.isArray(list)) throw new CloudSyncError(UNREADABLE_ANSWER);
  const campaigns = (list as CloudCampaign[]).map(readCloudCampaign);
  const kept = await loadKeptDataKey(session.token);
  const keys = new Map<number, CryptoKey>();
  if (kept) {
    keys.set(kept.generation, kept.key);
    // An old key is asked for only when a campaign needs it.
    const oldGeneration = kept.generation - 1;
    if (campaigns.some((campaign) => campaign.keyGeneration === oldGeneration)) {
      const oldKey = await openOldKey(kept, oldGeneration);
      if (oldKey) keys.set(oldGeneration, oldKey);
    }
  }
  const keyFor = (campaign: CloudCampaign) => keys.get(campaign.keyGeneration ?? kept?.generation ?? 1);
  return Promise.all(
    campaigns.map(async (campaign) => ({ ...campaign, name: await readableName(keyFor(campaign), campaign) })),
  );
}

/**
 * Downloads the campaign's backup, decrypts it, and restores it into this
 * browser. Throws a BackupError, and changes nothing, if it doesn't decrypt.
 * `confirmReplace` is asked first (with the backup), so the user can say no
 * before a campaign that is already here gets replaced. Returns the restored
 * campaign, or undefined if `confirmReplace` said no. `keyGeneration` is the
 * key the list says it was made with (the newest if not given); an old key's
 * backup opens only once the account holds that key open.
 */
export async function pullCampaign(
  campaignId: string,
  confirmReplace: (backup: CampaignBackup) => Promise<boolean>,
  keyGeneration?: number,
): Promise<Campaign | undefined> {
  const kept = await requireDataKey();
  const dataKey =
    keyGeneration === undefined || keyGeneration === kept.generation ? kept.key : await openOldKey(kept, keyGeneration);
  if (!dataKey) throw new CloudSyncError(NEEDS_OLD_CODE);
  const response = await send(campaignPath(campaignId), { loggedIn: true });
  const encrypted = backupFromZip(new Uint8Array(await response.arrayBuffer()));
  const backup = await decryptBackup(encrypted, dataKey);
  if (!(await confirmReplace(backup))) return undefined;
  return importCampaign(backup);
}

/** Deletes the online copy. The campaign in this browser isn't touched. */
export async function deleteCloudCampaign(campaignId: string): Promise<void> {
  await send(campaignPath(campaignId), { method: 'DELETE', loggedIn: true });
  saveBackupTime(campaignId, undefined);
}
