// Online backup: copies of whole campaigns kept on the AC Notes server
// (server/ in this repo). This browser's database stays the working copy.
// Nothing here runs by itself: every request is made because the user pressed
// a button, and the app works the same without a server.
//
// Backups belong to an account. Signing up or logging in gives this browser a
// session token, which it keeps (see cloudSettings.ts) and sends with each
// request. Logging in on another computer brings the backups there. An
// account's email must be confirmed (with the emailed link) before it can
// back up.
//
// The wire format is the backup zip from backup.ts. Backing up uploads the
// bytes exportCampaign() makes; restoring reads the download with
// backupFromZip() and imports it with importCampaign(), like importing a file.

import { loadSession, saveBackupTime, saveSession, syncServerUrl } from '../lib/cloudSettings';
import { backupFromZip, exportCampaign, importCampaign, type CampaignBackup } from './backup';
import type { Campaign } from './schema';

/** A campaign stored on the server, as the server lists it. */
export interface CloudCampaign {
  id: string;
  name: string;
  /** When the backup was made in the app (ISO 8601), if known. */
  exportedAt: string | null;
  /** When it reached the server (ISO 8601). */
  updatedAt: string;
  /** Size of the backup zip. */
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
  campaignCount: number;
}

/** A problem talking to the server. The message is written for the user. */
export class CloudSyncError extends Error {
  name = 'CloudSyncError';
}

/**
 * How long to wait for an answer. The server's free hosting goes to sleep when
 * unused, and the first request after that can take about a minute.
 */
const TIMEOUT_MS = 90_000;

const LOGGED_OUT = 'You’ve been logged out. Log in again.';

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
    if (response.status === 401 && session && loadSession()?.token === session.token) saveSession(undefined);
    throw new CloudSyncError(await refusal(response));
  }
  return response;
}

function campaignPath(campaignId: string): string {
  return `/api/campaigns/${encodeURIComponent(campaignId)}`;
}

/** Keeps the session from a sign-up, login, or password reset, and returns its account. */
async function keepSession(response: Response): Promise<CloudAccount> {
  const body: unknown = await response.json();
  if (typeof body !== 'object' || body === null || !('token' in body) || !('account' in body)) {
    throw new CloudSyncError('The backup server’s answer couldn’t be read.');
  }
  const { token, account } = body as { token: string; account: CloudAccount };
  saveSession({ token, username: account.username, emailVerified: account.emailVerified });
  return account;
}

/** Makes an account and logs this browser in. The server emails a link to confirm the address. */
export async function signUp(form: { username: string; email: string; password: string }): Promise<CloudAccount> {
  return keepSession(await send('/api/accounts', { method: 'POST', json: form }));
}

/** Logs this browser in, with a username or email (`login`) and password. */
export async function logIn(login: string, password: string): Promise<CloudAccount> {
  return keepSession(await send('/api/sessions', { method: 'POST', json: { login, password } }));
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
    saveSession(undefined);
  }
}

/** The logged-in account, or undefined (and no request) if this browser isn't logged in. */
export async function getAccount(): Promise<CloudAccount | undefined> {
  const session = loadSession();
  if (!session) return undefined;
  const response = await send('/api/accounts/me', { loggedIn: true });
  const account = (await response.json()) as CloudAccount;
  // Remembers whether the email is confirmed now (unless the browser logged out meanwhile).
  if (loadSession()?.token === session.token) saveSession({ ...session, emailVerified: account.emailVerified });
  return account;
}

/** Changes the password. Other browsers logged in to the account are logged out; this one stays. */
export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  await send('/api/accounts/me/password', {
    method: 'POST',
    json: { currentPassword, newPassword },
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

/** Sets a new password with the token from the emailed link, and logs this browser in. */
export async function resetPassword(token: string, newPassword: string): Promise<CloudAccount> {
  return keepSession(await send('/api/password-resets/complete', { method: 'POST', json: { token, newPassword } }));
}

/**
 * Deletes the account with every campaign backed up online, after checking
 * the password. Campaigns in this browser aren't touched.
 */
export async function deleteAccount(password: string): Promise<void> {
  await send('/api/accounts/me', { method: 'DELETE', json: { password }, loggedIn: true });
  saveSession(undefined);
}

/** Uploads the campaign, replacing its online copy if there is one. */
export async function pushCampaign(campaignId: string): Promise<CloudCampaign> {
  const zip = await exportCampaign(campaignId);
  const response = await send(campaignPath(campaignId), { method: 'PUT', zip, loggedIn: true });
  const campaign = (await response.json()) as CloudCampaign;
  saveBackupTime(campaignId, campaign.updatedAt);
  return campaign;
}

/** Every campaign the account has backed up, sorted by name. None (and no request) if not logged in. */
export async function listCloudCampaigns(): Promise<CloudCampaign[]> {
  if (!loadSession()) return [];
  const response = await send('/api/campaigns', { loggedIn: true });
  const list: unknown = await response.json();
  if (!Array.isArray(list)) throw new CloudSyncError('The backup server’s answer couldn’t be read.');
  return list as CloudCampaign[];
}

/**
 * Downloads the campaign's backup and restores it into this browser.
 * `confirmReplace` is asked first (with the backup), so the user can say no
 * before a campaign that is already here gets replaced. Returns the restored
 * campaign, or undefined if `confirmReplace` said no.
 */
export async function pullCampaign(
  campaignId: string,
  confirmReplace: (backup: CampaignBackup) => Promise<boolean>,
): Promise<Campaign | undefined> {
  const response = await send(campaignPath(campaignId), { loggedIn: true });
  const backup = backupFromZip(new Uint8Array(await response.arrayBuffer()));
  if (!(await confirmReplace(backup))) return undefined;
  return importCampaign(backup);
}

/** Deletes the online copy. The campaign in this browser isn't touched. */
export async function deleteCloudCampaign(campaignId: string): Promise<void> {
  await send(campaignPath(campaignId), { method: 'DELETE', loggedIn: true });
  saveBackupTime(campaignId, undefined);
}
