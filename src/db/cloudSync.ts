// Cloud backup: copies of whole campaigns kept on the AC Notes server
// (server/ in this repo). This browser's database stays the working copy.
// Nothing here runs by itself: every request is made because the user pressed
// a button on the Campaigns & backups page, and the app works the same
// without a server.
//
// The wire format is the backup zip from backup.ts. Backing up uploads the
// bytes exportCampaign() makes; restoring reads the download with
// backupFromZip() and imports it with importCampaign(), like importing a file.

import { loadSyncToken, syncServerUrl } from '../lib/cloudSettings';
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
  return `The server couldn’t do that (error ${response.status}). Try again in a minute.`;
}

/** Sends a request to the server with the sync token. Throws a CloudSyncError unless it succeeds. */
async function send(path: string, init: RequestInit = {}): Promise<Response> {
  const baseUrl = syncServerUrl();
  if (!baseUrl) throw new CloudSyncError('Cloud backup isn’t set up for this copy of the app.');
  const token = loadSyncToken().trim();
  if (token === '') throw new CloudSyncError('Enter the sync token first.');

  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${token}`);
  let response: Response;
  try {
    response = await fetch(baseUrl + path, { ...init, headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      throw new CloudSyncError('The server didn’t answer in time. Try again in a minute.');
    }
    throw new CloudSyncError('Couldn’t reach the server. Check your connection and try again.');
  }
  if (!response.ok) throw new CloudSyncError(await refusal(response));
  return response;
}

function campaignPath(campaignId: string): string {
  return `/api/campaigns/${encodeURIComponent(campaignId)}`;
}

/** Every campaign backed up on the server, sorted by name. */
export async function listCloudCampaigns(): Promise<CloudCampaign[]> {
  const response = await send('/api/campaigns');
  const list: unknown = await response.json();
  if (!Array.isArray(list)) throw new CloudSyncError('The server’s answer couldn’t be read.');
  return list as CloudCampaign[];
}

/** Uploads the campaign, replacing the copy on the server if there is one. */
export async function pushCampaign(campaignId: string): Promise<CloudCampaign> {
  const zip = await exportCampaign(campaignId);
  const response = await send(campaignPath(campaignId), {
    method: 'PUT',
    headers: { 'Content-Type': 'application/zip' },
    body: zip,
  });
  return (await response.json()) as CloudCampaign;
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
  const response = await send(campaignPath(campaignId));
  const backup = backupFromZip(new Uint8Array(await response.arrayBuffer()));
  if (!(await confirmReplace(backup))) return undefined;
  return importCampaign(backup);
}

/** Deletes the server's copy. The campaign in this browser isn't touched. */
export async function deleteCloudCampaign(campaignId: string): Promise<void> {
  await send(campaignPath(campaignId), { method: 'DELETE' });
}
