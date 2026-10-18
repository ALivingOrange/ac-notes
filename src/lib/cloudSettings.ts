// Settings for cloud backup (src/db/cloudSync.ts). The server's address is set
// when the app is built (VITE_SYNC_URL). The sync token is the server's shared
// secret: the user types it in once, and it is kept in localStorage on this
// device like other preferences, so it isn't part of backups.
//
// Kept apart from cloudSync.ts so the Campaigns page can show these without
// loading the backup code (and its zip library) until a button is pressed.

import { loadPreference, savePreference } from './preferences';

const TOKEN_KEY = 'syncToken';

/** The server's base URL, without a trailing slash, or undefined if this build has no server. */
export function syncServerUrl(): string | undefined {
  const url = (import.meta.env.VITE_SYNC_URL ?? '').trim().replace(/\/+$/, '');
  return url === '' ? undefined : url;
}

/** The token as the user typed it. */
export function loadSyncToken(): string {
  return loadPreference(TOKEN_KEY) ?? '';
}

export function saveSyncToken(token: string): void {
  savePreference(TOKEN_KEY, token === '' ? undefined : token);
}
