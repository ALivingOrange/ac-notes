// Online backup: copies of whole campaigns kept on the AC Notes server
// (server/ in this repo). This browser's database stays the working copy.
// Nothing here runs by itself: every request is made because the user pressed
// a button, and the app works the same without a server.
//
// Backups belong to a backup key, which this browser makes the first time it
// backs up, and keeps (see cloudSettings.ts). The key is all it takes to see,
// change, and decrypt its backups, so using the same key on another computer
// brings the backups there.
//
// Backups are end-to-end encrypted (src/lib/encryption.ts): the server never
// gets the key, only a login token derived from it, and it stores only
// ciphertext. The key's data key, which encrypts the backups, is kept on the
// server encrypted with another value derived from the key.
//
// The wire format is the backup zip from backup.ts, with what the user wrote
// encrypted (backupEncryption.ts). Backing up encrypts the campaign and
// uploads it; restoring reads the download with backupFromZip(), decrypts it,
// and imports it with importCampaign(), like importing a file.

import { generateBackupKey, normalizeBackupKey } from '../lib/backupKey';
import {
  loadBackupKey,
  loadWrappedDataKey,
  saveBackupKey,
  saveBackupKeySaved,
  saveBackupTime,
  saveWrappedDataKey,
  syncServerUrl,
} from '../lib/cloudSettings';
import { createDataKey, DecryptionError, deriveRecoverySecrets, unwrapDataKey } from '../lib/encryption';
import { backupFromZip, backupToZip, BackupError, importCampaign, readCampaignBackup, type CampaignBackup } from './backup';
import { decryptBackup, decryptCampaignName, encryptBackup } from './backupEncryption';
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

/** What the server knows about a backup key. */
export interface BackupAccount {
  /** When the key was made (ISO 8601). */
  createdAt: string;
  /** Bytes the key's backups take up together. */
  usedBytes: number;
  /** Most bytes the key's backups may take up. */
  quotaBytes: number;
  campaignCount: number;
}

/** What the server answers about a key: its usage, and its data key in encrypted form. */
interface AccountAnswer extends BackupAccount {
  wrappedDataKey: string;
}

/** Shown when a campaign's name on the server doesn't decrypt. */
export const UNREADABLE_NAME = 'Can’t be opened with this key';

const UNREADABLE_ANSWER = 'The backup server’s answer couldn’t be read.';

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
  if (response.status === 401) return 'This backup key isn’t recognized.';
  return `The backup server couldn’t do that (error ${response.status}). Try again in a minute.`;
}

/**
 * Sends a request to the server, with the login token of `key` if given.
 * Throws a CloudSyncError unless it succeeds.
 */
async function send(path: string, init: RequestInit = {}, key?: string): Promise<Response> {
  const baseUrl = syncServerUrl();
  if (!baseUrl) throw new CloudSyncError('Online backup isn’t available in this copy of the app.');

  const headers = new Headers(init.headers);
  if (key !== undefined) {
    const { recoveryProof } = await deriveRecoverySecrets(key);
    headers.set('Authorization', `Bearer ${recoveryProof}`);
  }
  let response: Response;
  try {
    response = await fetch(baseUrl + path, { ...init, headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      throw new CloudSyncError('The backup server didn’t answer in time. Try again in a minute.');
    }
    throw new CloudSyncError('Couldn’t connect. Check your internet connection and try again.');
  }
  if (!response.ok) throw new CloudSyncError(await refusal(response));
  return response;
}

/** This browser's key. Throws if there is no key yet. */
function requireKey(): string {
  const key = loadBackupKey();
  if (key === undefined) throw new CloudSyncError('Back up a campaign first, or use the backup key you have.');
  return key;
}

/** Like send, with this browser's key. Throws if there is no key yet. */
async function sendWithKey(path: string, init: RequestInit = {}): Promise<Response> {
  return send(path, init, requireKey());
}

function campaignPath(campaignId: string): string {
  return `/api/campaigns/${encodeURIComponent(campaignId)}`;
}

/** What the server knows about `key`. */
async function fetchAccount(key: string): Promise<AccountAnswer> {
  const response = await send('/api/owners/me', {}, key);
  const answer = (await response.json()) as Partial<AccountAnswer>;
  if (typeof answer.wrappedDataKey !== 'string') throw new CloudSyncError(UNREADABLE_ANSWER);
  return answer as AccountAnswer;
}

/** The data key in `wrappedDataKey`, unlocked with `key`. Throws a CloudSyncError if `key` can't unlock it. */
async function unlockDataKey(key: string, wrappedDataKey: string): Promise<CryptoKey> {
  const { wrapKey } = await deriveRecoverySecrets(key);
  try {
    return await unwrapDataKey(wrapKey, wrappedDataKey, 'password');
  } catch (error) {
    if (!(error instanceof DecryptionError)) throw error;
    throw new CloudSyncError(
      'This backup key can’t open its online backups. They may have been changed on the server. Nothing was changed here.',
    );
  }
}

/** The data key of this browser's key, from this browser if it has it, else from the server. */
async function dataKey(): Promise<CryptoKey> {
  const key = requireKey();
  let wrappedDataKey = loadWrappedDataKey();
  if (wrappedDataKey === undefined) {
    wrappedDataKey = (await fetchAccount(key)).wrappedDataKey;
    saveWrappedDataKey(wrappedDataKey);
  }
  return unlockDataKey(key, wrappedDataKey);
}

/**
 * Makes a new backup key with a new data key, registers it with the server
 * (by its login token and the encrypted data key; the key itself never leaves
 * this browser), and keeps it as this browser's key. Returns it (formatted).
 */
export async function createBackupKey(): Promise<string> {
  const key = generateBackupKey();
  const { recoveryProof: loginToken, wrapKey } = await deriveRecoverySecrets(key);
  const { wrappedDataKey } = await createDataKey(wrapKey, wrapKey);
  await send('/api/owners', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ loginToken, wrappedDataKey }),
  });
  saveBackupKey(key);
  saveWrappedDataKey(wrappedDataKey);
  return key;
}

/**
 * Uploads the campaign, replacing its online copy if there is one. The first
 * time, this makes a backup key, and returns it as `newKey` so the user can be
 * asked to save it.
 */
export async function pushCampaign(campaignId: string): Promise<{ campaign: CloudCampaign; newKey?: string }> {
  const backup = await readCampaignBackup(campaignId);
  const newKey = loadBackupKey() === undefined ? await createBackupKey() : undefined;
  const zip = await backupToZip(await encryptBackup(backup, await dataKey()));
  const response = await sendWithKey(campaignPath(campaignId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/zip' },
    body: zip,
  });
  const saved = (await response.json()) as CloudCampaign;
  // The server knows only the encrypted name.
  const campaign = { ...saved, name: backup.campaign.name };
  saveBackupTime(campaignId, campaign.updatedAt);
  return newKey === undefined ? { campaign } : { campaign, newKey };
}

/** The campaign's name, decrypted, or UNREADABLE_NAME if it doesn't decrypt. */
async function readableName(key: CryptoKey, campaign: CloudCampaign): Promise<string> {
  try {
    return await decryptCampaignName(key, campaign.id, campaign.name);
  } catch (error) {
    if (error instanceof BackupError) return UNREADABLE_NAME;
    throw error;
  }
}

/** Every campaign backed up with this browser's key, sorted by name. None (and no request) without a key. */
export async function listCloudCampaigns(): Promise<CloudCampaign[]> {
  if (loadBackupKey() === undefined) return [];
  const response = await sendWithKey('/api/campaigns');
  const list: unknown = await response.json();
  if (!Array.isArray(list)) throw new CloudSyncError(UNREADABLE_ANSWER);
  const key = await dataKey();
  const campaigns = list as CloudCampaign[];
  return Promise.all(campaigns.map(async (campaign) => ({ ...campaign, name: await readableName(key, campaign) })));
}

/** How much this browser's key stores, or undefined (and no request) without a key. */
export async function getBackupAccount(): Promise<BackupAccount | undefined> {
  const key = loadBackupKey();
  if (key === undefined) return undefined;
  const { wrappedDataKey, ...account } = await fetchAccount(key);
  saveWrappedDataKey(wrappedDataKey);
  return account;
}

/**
 * Makes `input` (a key as the user typed or pasted it) this browser's backup
 * key, after checking with the server that the key exists and that it opens
 * the key's data key. Nothing changes if not.
 */
export async function enterBackupKey(input: string): Promise<BackupAccount> {
  const key = normalizeBackupKey(input);
  if (key === undefined) throw new CloudSyncError('That doesn’t look like a backup key. Did you copy the right thing?');
  const { wrappedDataKey, ...account } = await fetchAccount(key);
  await unlockDataKey(key, wrappedDataKey);
  saveBackupKey(key);
  saveWrappedDataKey(wrappedDataKey);
  // The user had the key, so it is saved somewhere already.
  saveBackupKeySaved(true);
  return account;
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
  const response = await sendWithKey(campaignPath(campaignId));
  const encrypted = backupFromZip(new Uint8Array(await response.arrayBuffer()));
  const backup = await decryptBackup(encrypted, await dataKey());
  if (!(await confirmReplace(backup))) return undefined;
  return importCampaign(backup);
}

/** Deletes the online copy. The campaign in this browser isn't touched. */
export async function deleteCloudCampaign(campaignId: string): Promise<void> {
  await sendWithKey(campaignPath(campaignId), { method: 'DELETE' });
  saveBackupTime(campaignId, undefined);
}

/**
 * Deletes every online backup made with this browser's key, and the key
 * itself, which then stops working everywhere. Campaigns in this browser
 * aren't touched.
 */
export async function deleteBackupAccount(): Promise<void> {
  await sendWithKey('/api/owners/me', { method: 'DELETE' });
  saveBackupKey(undefined);
}
