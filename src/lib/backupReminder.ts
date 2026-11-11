// The sidebar's reminder to back up: how long ago the open campaign was last
// backed up, online or to a file (see latestBackupTime in cloudSettings.ts).

/** Older than this many days, the reminder stands out. */
export const BACKUP_STALE_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

export interface BackupReminder {
  text: string;
  /** Never backed up, or not for over BACKUP_STALE_DAYS days. */
  stale: boolean;
}

/** Midnight at the start of the date's day, in local time. */
function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/**
 * "Backed up today", "Last backed up yesterday", "Last backed up 12 days ago",
 * or "Never backed up". Days are calendar days in local time, so a backup last
 * night is "yesterday" this morning. A time in the future (a clock that was
 * wrong) counts as today.
 */
export function describeLastBackup(time: string | undefined, now: Date): BackupReminder {
  const backedUp = time === undefined ? NaN : Date.parse(time);
  if (Number.isNaN(backedUp)) return { text: 'Never backed up', stale: true };
  // Rounded, since a day with a daylight saving change is an hour longer or shorter.
  const days = Math.max(0, Math.round((startOfDay(now) - startOfDay(new Date(backedUp))) / DAY_MS));
  const text =
    days === 0 ? 'Backed up today' : days === 1 ? 'Last backed up yesterday' : `Last backed up ${days} days ago`;
  return { text, stale: days > BACKUP_STALE_DAYS };
}
