// Online backup: copies of whole campaigns kept on the AC Notes server
// (server/ in this repo). This browser's database stays the working copy.
// Nothing here runs by itself: every request is made because the user pressed
// a button, and the app works the same without a server.
//
// Backups belong to a backup key, which the server makes the first time this
// browser backs up, and which this browser keeps (see cloudSettings.ts). The
// key is all it takes to see and change its backups, so using the same key on
// another computer brings the backups there.
//
// The wire format is the backup zip from backup.ts. Backing up uploads the
// bytes exportCampaign() makes; restoring reads the download with
// backupFromZip() and imports it with importCampaign(), like importing a file.

import { normalizeBackupKey } from '../lib/backupKey';
import {
  loadBackupKey,
  saveBackupKey,
  saveBackupKeySaved,
  saveBackupTime,
  syncServerUrl,
} from '../lib/cloudSettings';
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
 * Sends a request to the server, with `key` if given. Throws a CloudSyncError
 * unless it succeeds.
 */
async function send(path: string, init: RequestInit = {}, key?: string): Promise<Response> {
  const baseUrl = syncServerUrl();
  if (!baseUrl) throw new CloudSyncError('Online backup isn’t available in this copy of the app.');

  const headers = new Headers(init.headers);
  if (key !== undefined) headers.set('Authorization', `Bearer ${key}`);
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

/** Like send, with this browser's key. Throws if there is no key yet. */
async function sendWithKey(path: string, init: RequestInit = {}): Promise<Response> {
  const key = loadBackupKey();
  if (key === undefined) throw new CloudSyncError('Back up a campaign first, or use the backup key you have.');
  return send(path, init, key);
}

function campaignPath(campaignId: string): string {
  return `/api/campaigns/${encodeURIComponent(campaignId)}`;
}

/** Asks the server for a new backup key, and keeps it as this browser's key. Returns it (formatted). */
export async function createBackupKey(): Promise<string> {
  const response = await send('/api/owners', { method: 'POST' });
  const body: unknown = await response.json();
  const key =
    typeof body === 'object' && body !== null && 'key' in body && typeof body.key === 'string'
      ? normalizeBackupKey(body.key)
      : undefined;
  if (key === undefined) throw new CloudSyncError('The backup server’s answer couldn’t be read.');
  saveBackupKey(key);
  return loadBackupKey() ?? key;
}

/**
 * Uploads the campaign, replacing its online copy if there is one. The first
 * time, this makes a backup key, and returns it as `newKey` so the user can be
 * asked to save it.
 */
export async function pushCampaign(campaignId: string): Promise<{ campaign: CloudCampaign; newKey?: string }> {
  const zip = await exportCampaign(campaignId);
  const newKey = loadBackupKey() === undefined ? await createBackupKey() : undefined;
  const response = await sendWithKey(campaignPath(campaignId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/zip' },
    body: zip,
  });
  const campaign = (await response.json()) as CloudCampaign;
  saveBackupTime(campaignId, campaign.updatedAt);
  return newKey === undefined ? { campaign } : { campaign, newKey };
}

/** Every campaign backed up with this browser's key, sorted by name. None (and no request) without a key. */
export async function listCloudCampaigns(): Promise<CloudCampaign[]> {
  if (loadBackupKey() === undefined) return [];
  const response = await sendWithKey('/api/campaigns');
  const list: unknown = await response.json();
  if (!Array.isArray(list)) throw new CloudSyncError('The backup server’s answer couldn’t be read.');
  return list as CloudCampaign[];
}

/** How much this browser's key stores, or undefined (and no request) without a key. */
export async function getBackupAccount(): Promise<BackupAccount | undefined> {
  if (loadBackupKey() === undefined) return undefined;
  const response = await sendWithKey('/api/owners/me');
  return (await response.json()) as BackupAccount;
}

/**
 * Makes `input` (a key as the user typed or pasted it) this browser's backup
 * key, after checking with the server that the key exists. Nothing changes if
 * it doesn't.
 */
export async function enterBackupKey(input: string): Promise<BackupAccount> {
  const key = normalizeBackupKey(input);
  if (key === undefined) throw new CloudSyncError('That doesn’t look like a backup key. Did you copy the right thing?');
  const response = await send('/api/owners/me', {}, key);
  const account = (await response.json()) as BackupAccount;
  saveBackupKey(key);
  // The user had the key, so it is saved somewhere already.
  saveBackupKeySaved(true);
  return account;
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
  const response = await sendWithKey(campaignPath(campaignId));
  const backup = backupFromZip(new Uint8Array(await response.arrayBuffer()));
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
