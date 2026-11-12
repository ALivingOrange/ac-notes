// Settings for online backup (src/db/cloudSync.ts). The server's address is
// set when the app is built (VITE_SYNC_URL). The login, when there is one, is
// kept in localStorage on this device like other preferences, so it isn't
// part of backups; so are the times each campaign was last backed up with it,
// and the times each was last exported to a file (for the sidebar's "Last
// backed up" reminder).
// The key that opens the backups is kept apart (src/db/dataKeyStore.ts).
//
// Kept apart from cloudSync.ts so the Campaigns page can show these without
// loading the backup code (and its zip library) until a button is pressed.

import { loadPreference, savePreference } from './preferences';

const SESSION_PREFERENCE = 'backupSession';
const TIMES_PREFERENCE = 'backupTimes';
const EXPORT_TIMES_PREFERENCE = 'exportTimes';

/** Called whenever a backup or export time changes, so the reminder updates without a reload. */
const timeListeners = new Set<() => void>();

/** Calls `listener` after each change to the backup or export times. Returns a function that stops it. */
export function subscribeToBackupTimes(listener: () => void): () => void {
  timeListeners.add(listener);
  return () => timeListeners.delete(listener);
}

function notifyTimeListeners(): void {
  for (const listener of timeListeners) listener();
}

/** What can be done with an account's backups. See BackupState in server/src/db.ts. */
export type BackupState = 'ready' | 'locked' | 'none';

/** This browser's login to the backup server. */
export interface CloudSession {
  /** Sent with each request. The server keeps only a hash of it. Opens nothing by itself: backups are encrypted. */
  token: string;
  /** Shown as "Logged in as …". */
  username: string;
  /**
   * What the server last said about the account, kept here so the app can show
   * "confirm your email" or "your backups are locked" without asking.
   */
  emailVerified: boolean;
  backupState: BackupState;
  /** When locked backups will be deleted (ISO 8601). */
  backupsDeleteAt: string | null;
  /**
   * When the backups made with an old key, which only its old recovery code
   * opens, will be deleted (ISO 8601). A paid account backs up with a new key meanwhile.
   */
  oldBackupsDeleteAt: string | null;
  /**
   * Whether the account has online storage. When the server's free spots are
   * all taken, a new account waits in line for one, and can't back up until then.
   * A paid account has storage without one.
   */
  storageGranted: boolean;
}

/** The notice the Online backup section shows about the account, if any: one at a time, most urgent first. */
export type AccountNotice = 'confirmEmail' | 'waitingForSpot' | undefined;

export function accountNotice(session: CloudSession): AccountNotice {
  if (!session.emailVerified) return 'confirmEmail';
  // Locked backups have their own panel, which says what can be done.
  if (!session.storageGranted && session.backupState !== 'locked') return 'waitingForSpot';
  return undefined;
}

/** Whether the account may back up, as far as the server last said (the data key is checked apart). */
export function mayBackUp(session: CloudSession): boolean {
  return session.emailVerified && session.storageGranted && session.backupState !== 'locked';
}

/** The server's base URL, without a trailing slash, or undefined if this build has no server. */
export function syncServerUrl(): string | undefined {
  const url = (import.meta.env.VITE_SYNC_URL ?? '').trim().replace(/\/+$/, '');
  return url === '' ? undefined : url;
}

function readBackupState(value: unknown): BackupState {
  return value === 'locked' || value === 'none' ? value : 'ready';
}

/** This browser's login, or undefined if it isn't logged in. */
export function loadSession(): CloudSession | undefined {
  try {
    const session: unknown = JSON.parse(loadPreference(SESSION_PREFERENCE) ?? 'null');
    if (
      typeof session === 'object' &&
      session !== null &&
      'token' in session &&
      'username' in session &&
      typeof session.token === 'string' &&
      typeof session.username === 'string'
    ) {
      return {
        token: session.token,
        username: session.username,
        emailVerified: 'emailVerified' in session && session.emailVerified === true,
        backupState: 'backupState' in session ? readBackupState(session.backupState) : 'ready',
        backupsDeleteAt:
          'backupsDeleteAt' in session && typeof session.backupsDeleteAt === 'string' ? session.backupsDeleteAt : null,
        oldBackupsDeleteAt:
          'oldBackupsDeleteAt' in session && typeof session.oldBackupsDeleteAt === 'string'
            ? session.oldBackupsDeleteAt
            : null,
        // Sessions kept before there were spots to wait for had storage.
        storageGranted: !('storageGranted' in session && session.storageGranted === false),
      };
    }
  } catch {
    // Unreadable: treated as logged out.
  }
  return undefined;
}

/**
 * Remembers this browser's login, or forgets it (logs out) if `session` is
 * undefined. Logging out, or in as someone else, clears the backup times:
 * they were about that account's backups.
 */
export function saveSession(session: CloudSession | undefined): void {
  const previous = loadSession();
  const clearTimes = session === undefined || previous?.username.toLowerCase() !== session.username.toLowerCase();
  if (clearTimes) savePreference(TIMES_PREFERENCE, undefined);
  savePreference(SESSION_PREFERENCE, session === undefined ? undefined : JSON.stringify(session));
  if (clearTimes) notifyTimeListeners();
}

/** Campaign id → a time (ISO 8601): of the last online backup with this login, or of the last export. */
type CampaignTimes = Record<string, string>;

function loadTimes(preference: string): CampaignTimes {
  try {
    const times: unknown = JSON.parse(loadPreference(preference) ?? '{}');
    return typeof times === 'object' && times !== null && !Array.isArray(times) ? (times as CampaignTimes) : {};
  } catch {
    return {};
  }
}

function loadTime(preference: string, campaignId: string): string | undefined {
  const time = loadTimes(preference)[campaignId];
  return typeof time === 'string' ? time : undefined;
}

function saveTime(preference: string, campaignId: string, time: string | undefined): void {
  const times = loadTimes(preference);
  if (time === undefined) delete times[campaignId];
  else times[campaignId] = time;
  savePreference(preference, JSON.stringify(times));
  notifyTimeListeners();
}

/** When the campaign was last backed up online from this browser, if it was. */
export function lastBackupTime(campaignId: string): string | undefined {
  return loadTime(TIMES_PREFERENCE, campaignId);
}

/** Records a backup of the campaign at `time`, or forgets its time if `time` is undefined. */
export function saveBackupTime(campaignId: string, time: string | undefined): void {
  saveTime(TIMES_PREFERENCE, campaignId, time);
}

/** When the campaign was last exported to a file from this browser, if it was. Logging out keeps it. */
export function lastExportTime(campaignId: string): string | undefined {
  return loadTime(EXPORT_TIMES_PREFERENCE, campaignId);
}

/** Records an export of the campaign to a file at `time` (ISO 8601). */
export function saveExportTime(campaignId: string, time: string): void {
  saveTime(EXPORT_TIMES_PREFERENCE, campaignId, time);
}

/** The latest of the campaign's last online backup and last export, if it has either. */
export function latestBackupTime(campaignId: string): string | undefined {
  const times = [lastBackupTime(campaignId), lastExportTime(campaignId)].filter(
    (time): time is string => time !== undefined && !Number.isNaN(Date.parse(time)),
  );
  return times.sort((a, b) => Date.parse(b) - Date.parse(a))[0];
}

/** The localStorage keys of the times, to notice changes made in another tab. */
export const BACKUP_TIME_PREFERENCES = [TIMES_PREFERENCE, EXPORT_TIMES_PREFERENCE];
