// Settings for online backup (src/db/cloudSync.ts). The server's address is
// set when the app is built (VITE_SYNC_URL). The backup key, when there is
// one, is kept in localStorage on this device like other preferences, so it
// isn't part of backups; so are the times each campaign was last backed up
// with it, and whether the user said they saved the key somewhere.
//
// Kept apart from cloudSync.ts so the Campaigns page can show these without
// loading the backup code (and its zip library) until a button is pressed.

import { formatBackupKey, normalizeBackupKey } from './backupKey';
import { loadPreference, savePreference } from './preferences';

const KEY_PREFERENCE = 'backupKey';
const TIMES_PREFERENCE = 'backupTimes';
const SAVED_PREFERENCE = 'backupKeySaved';

/** The server's base URL, without a trailing slash, or undefined if this build has no server. */
export function syncServerUrl(): string | undefined {
  const url = (import.meta.env.VITE_SYNC_URL ?? '').trim().replace(/\/+$/, '');
  return url === '' ? undefined : url;
}

/** This browser's backup key (formatted), or undefined if it has none yet. */
export function loadBackupKey(): string | undefined {
  const normalized = normalizeBackupKey(loadPreference(KEY_PREFERENCE) ?? '');
  return normalized === undefined ? undefined : formatBackupKey(normalized);
}

/**
 * Remembers `key` (in any form normalizeBackupKey accepts) as this browser's
 * backup key, or forgets the key if it is undefined. When the key changes,
 * the backup times and "saved it" flag are cleared: they were about the old
 * key's backups.
 */
export function saveBackupKey(key: string | undefined): void {
  const normalized = key === undefined ? undefined : normalizeBackupKey(key);
  const formatted = normalized === undefined ? undefined : formatBackupKey(normalized);
  if (formatted === loadBackupKey()) return;
  savePreference(KEY_PREFERENCE, formatted);
  savePreference(TIMES_PREFERENCE, undefined);
  savePreference(SAVED_PREFERENCE, undefined);
}

/** Campaign id → when it was last backed up online with this key (ISO 8601). */
type BackupTimes = Record<string, string>;

function loadBackupTimes(): BackupTimes {
  try {
    const times: unknown = JSON.parse(loadPreference(TIMES_PREFERENCE) ?? '{}');
    return typeof times === 'object' && times !== null && !Array.isArray(times) ? (times as BackupTimes) : {};
  } catch {
    return {};
  }
}

/** When the campaign was last backed up online with this browser's key, if it was. */
export function lastBackupTime(campaignId: string): string | undefined {
  const time = loadBackupTimes()[campaignId];
  return typeof time === 'string' ? time : undefined;
}

/** Records a backup of the campaign at `time`, or forgets its time if `time` is undefined. */
export function saveBackupTime(campaignId: string, time: string | undefined): void {
  const times = loadBackupTimes();
  if (time === undefined) delete times[campaignId];
  else times[campaignId] = time;
  savePreference(TIMES_PREFERENCE, JSON.stringify(times));
}

/** Whether the user said they saved this browser's backup key somewhere. */
export function loadBackupKeySaved(): boolean {
  return loadPreference(SAVED_PREFERENCE) === 'true';
}

export function saveBackupKeySaved(saved: boolean): void {
  savePreference(SAVED_PREFERENCE, saved ? 'true' : undefined);
}
