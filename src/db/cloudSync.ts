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
// deleted after a wait unless the code turns up.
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
  type AccountSecrets,
} from '../lib/encryption';
import { generateRecoveryCode, normalizeRecoveryCode } from '../lib/recoveryCode';
import { backupFromZip, backupToZip, BackupError, importCampaign, readCampaignBackup, type CampaignBackup } from './backup';
import { decryptBackup, decryptCampaignName, encryptBackup } from './backupEncryption';
import { forgetDataKey, loadDataKey, saveDataKey } from './dataKeyStore';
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
}

/** What the server says about itself, before signing up. */
export interface ServerStatus {
  /** How many more accounts get online storage right away. 0 means new accounts wait for a spot. */
  slotsLeft: number;
  /** Most bytes a free account's backups may take up. */
  quotaBytes: number;
}

/** What the server answers about an account: all of that, and its data key in encrypted form. */
interface AccountAnswer extends CloudAccount {
  wrappedDataKey: string | null;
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
async function send(path: string, { method = 'GET', json, zip, loggedIn = false }: SendOptions = {}): Promise<Response> {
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

/** The account's public part, without its data key. */
function publicAccount({ wrappedDataKey: _wrappedDataKey, ...account }: AccountAnswer): CloudAccount {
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

/**
 * An account as the server sent it. An older server doesn't send
 * storageGranted (every account had storage then), nor the records quota
 * (then the app leaves that check to the server).
 */
function readAccount(account: AccountAnswer): AccountAnswer {
  const { usedRecordBytes, recordsQuotaBytes, ...rest } = account;
  const records = { usedRecordBytes: optionalBytes(usedRecordBytes), recordsQuotaBytes: optionalBytes(recordsQuotaBytes) };
  return {
    ...rest,
    ...(records.usedRecordBytes !== undefined && records.recordsQuotaBytes !== undefined && records),
    storageGranted: account.storageGranted !== false,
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
  const { username, emailVerified, backupState, backupsDeleteAt, storageGranted } = account;
  return { token, username, emailVerified, backupState, backupsDeleteAt, storageGranted };
}

/** Remembers what the server last said about this browser's account, unless the browser logged out meanwhile. */
function rememberAccount(token: string, account: CloudAccount): void {
  if (loadSession()?.token === token) saveSession(sessionOf(token, account));
}

/**
 * Makes the login this browser's, with the data key it opens. For an account
 * with no key (`none`), makes one, with the recovery code that goes with it:
 * only here, while the password is at hand. A locked account gets no key.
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
  if (dataKey) await saveDataKey(token, dataKey);
  if (account.backupState !== 'none') return { account: publicAccount(account) };

  const made = await newDataKeyFor(secrets.wrapKey);
  await send('/api/accounts/me/data-key', {
    method: 'POST',
    json: { loginSecret: secrets.loginSecret, ...made.form },
    loggedIn: true,
  });
  await saveDataKey(token, made.dataKey);
  const ready = { ...publicAccount(account), backupState: 'ready' as const };
  saveSession(sessionOf(token, ready));
  return { account: ready, recoveryCode: made.recoveryCode };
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
  await saveDataKey(token, made.dataKey);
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

/** The data key, which backing up and restoring need. */
async function requireDataKey(): Promise<CryptoKey> {
  const session = loadSession();
  if (!session) throw new CloudSyncError('Log in first.');
  const key = await loadDataKey(session.token);
  if (!key) throw new CloudSyncError('Enter your password first, to unlock your online backups in this browser.');
  return key;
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

async function readRecoveryWrappedKey(response: Response): Promise<string> {
  const { recoveryWrappedDataKey } = (await response.json()) as { recoveryWrappedDataKey: unknown };
  if (typeof recoveryWrappedDataKey !== 'string') throw new CloudSyncError(UNREADABLE_ANSWER);
  return recoveryWrappedDataKey;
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
  const { secrets, settings } = await newPasswordSecrets(newPassword);
  const wrappedDataKey = await rewrapFromRecovery(recoveryWrapped, recovery.wrapKey, secrets.wrapKey);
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
  const wrappedDataKey = await rewrapFromRecovery(await readRecoveryWrappedKey(response), recovery.wrapKey, secrets.wrapKey);
  await send('/api/accounts/me/recover', {
    method: 'POST',
    json: { loginSecret: secrets.loginSecret, recoveryProof: recovery.recoveryProof, wrappedDataKey },
    loggedIn: true,
  });
  await saveDataKey(session.token, await unwrapDataKey(secrets.wrapKey, wrappedDataKey, 'password'));
  const account = publicAccount(await fetchAccount());
  rememberAccount(session.token, account);
  return account;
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

/** Uploads the campaign, encrypted, replacing its online copy if there is one. */
export async function pushCampaign(campaignId: string): Promise<CloudCampaign> {
  const dataKey = await requireDataKey();
  const backup = await readCampaignBackup(campaignId);
  const zip = await backupToZip(await encryptBackup(backup, dataKey));
  const response = await send(campaignPath(campaignId), { method: 'PUT', zip, loggedIn: true });
  const saved = (await response.json()) as CloudCampaign;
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

/** Every campaign the account has backed up, sorted by name. None (and no request) if not logged in. */
export async function listCloudCampaigns(): Promise<CloudCampaign[]> {
  const session = loadSession();
  if (!session) return [];
  const response = await send('/api/campaigns', { loggedIn: true });
  const list: unknown = await response.json();
  if (!Array.isArray(list)) throw new CloudSyncError(UNREADABLE_ANSWER);
  const key = await loadDataKey(session.token);
  const campaigns = list as CloudCampaign[];
  return Promise.all(campaigns.map(async (campaign) => ({ ...campaign, name: await readableName(key, campaign) })));
}

/**
 * Downloads the campaign's backup, decrypts it, and restores it into this
 * browser. Throws a BackupError, and changes nothing, if it doesn't decrypt.
 * `confirmReplace` is asked first (with the backup), so the user can say no
 * before a campaign that is already here gets replaced. Returns the restored
 * campaign, or undefined if `confirmReplace` said no.
 */
export async function pullCampaign(
  campaignId: string,
  confirmReplace: (backup: CampaignBackup) => Promise<boolean>,
): Promise<Campaign | undefined> {
  const dataKey = await requireDataKey();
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
