// Cleans up free accounts that were left behind, so their slots of online
// storage go to someone who uses them. Paid accounts (owners.paid_until in the
// future) are never touched. The periods are CLEANUP_PERIODS in app.ts.
//
//   1. An account with backups that nobody used (logged in, or made any request
//      with a session) for 6 months is emailed: its backups will be cleared in
//      30 days unless someone logs in. The 30 days start once the email has
//      really gone; if the daily email cap or the relay stops it, a later run
//      tries again. Any use before then cancels it (recordUse in db.ts).
//   2. 30 days after that email, the backups are cleared, as purgeDueBackups
//      clears locked ones. The account stays, with no backups, so rule 3 then
//      deletes it 30 days later.
//   3. An account with no backups is deleted 30 days after sign-up, or after its
//      last backup went (deleted, or cleared by rule 2 or by a lock running
//      out). No email. Its slot goes to the account that has waited longest.
//
// Locked backups (a password reset without the recovery code) have their own
// 30-day wait, which nothing here cuts short; once purged, rule 3 applies.
//
// There is no timer (the free server sleeps), so this runs on every start, and
// after a request once CLEANUP_INTERVAL_MS has passed since the last run
// (cleanupScheduler), since a server in use may not restart for weeks. Each run
// takes a few accounts per step (CLEANUP_BATCH_SIZE), oldest first. Each
// change is checked again under the owner's lock, which uploads take too.

import type pg from 'pg';
import { CLEANUP_BATCH_SIZE, CLEANUP_PERIODS } from './app.js';
import {
  clearUnusedBackups,
  deleteEmptyAccounts,
  findUnusedAccounts,
  grantFreeSlots,
  markUnusedNoticeSent,
  tryRecordEmail,
  type CleanupPeriods,
  type UnusedAccount,
} from './db.js';
import type { ImageStore } from './imageStore.js';
import type { Mailer } from './mailer.js';

export interface CleanupOptions {
  pool: pg.Pool;
  imageStore?: ImageStore;
  mailer: Mailer;
  /** Where the app is, for the link in the notice. */
  appUrl: string;
  /** The server-wide daily email cap (EMAILS_PER_DAY), which the notices count against. */
  emailsPerDay: number;
  /** How many free slots there are (FREE_SLOTS), to give the ones deleted accounts had. */
  freeSlots: number;
  /** The time in milliseconds, for the daily email count. Tests pass a fake clock. */
  now?: () => number;
  periods?: CleanupPeriods;
  batchSize?: number;
}

export interface CleanupResult {
  noticesSent: number;
  backupsCleared: number;
  accountsDeleted: number;
}

function noticeEmail(account: UnusedAccount, appUrl: string, periods: CleanupPeriods) {
  const date = account.clearAt.toISOString().slice(0, 10);
  return {
    to: account.email,
    subject: 'Your AC Notes online backups will be deleted',
    text:
      `Hi ${account.username},\n\nYour free AC Notes account hasn’t been used in ${periods.unusedNoticeMonths} months, so to make room ` +
      `for others, its online backups will be deleted on ${date}. Campaigns in your browser aren’t affected.\n\n` +
      `To keep your backups, log in before then:\n${appUrl}/#/campaign/online-backup\n\n` +
      'If you don’t need them any more, you can ignore this email. An account with no backups is removed ' +
      `${periods.emptyDeleteDays} days after its last one is gone.`,
  };
}

/**
 * Emails the accounts due a notice, and notes each one that went. Stops at the
 * daily email cap, or if the relay fails, leaving the rest for a later run.
 */
async function sendUnusedNotices(options: CleanupOptions, periods: CleanupPeriods, limit: number): Promise<number> {
  const { pool, mailer, appUrl, emailsPerDay, now = Date.now } = options;
  let sent = 0;
  for (const account of await findUnusedAccounts(pool, periods, limit)) {
    if (!(await tryRecordEmail(pool, new Date(now()), emailsPerDay))) break;
    try {
      await mailer.send(noticeEmail(account, appUrl, periods));
    } catch (error) {
      console.error('An email couldn’t be sent:', error);
      break;
    }
    if (await markUnusedNoticeSent(pool, account.ownerId, periods.unusedNoticeMonths)) sent += 1;
  }
  return sent;
}

/** Runs start at least this far apart while the server is up. */
export const CLEANUP_INTERVAL_MS = 24 * 60 * 60 * 1000;

/**
 * A function that starts `run` without waiting for it, unless a run is still
 * going or one started less than CLEANUP_INTERVAL_MS ago (by `now`). Call it on
 * start and after each request; there's no timer.
 */
export function cleanupScheduler(run: () => Promise<unknown>, now: () => number = Date.now): () => void {
  let lastStart: number | undefined;
  let running = false;
  return function runIfDue() {
    const time = now();
    if (running || (lastStart !== undefined && time - lastStart < CLEANUP_INTERVAL_MS)) return;
    running = true;
    lastStart = time;
    void run()
      .catch((error: unknown) => console.error('Could not clean up unused accounts:', error))
      .finally(() => {
        running = false;
      });
  };
}

/** Runs the three rules once, in the order above. */
export async function cleanUpAccounts(options: CleanupOptions): Promise<CleanupResult> {
  const { pool, imageStore, freeSlots, periods = CLEANUP_PERIODS, batchSize = CLEANUP_BATCH_SIZE } = options;
  const noticesSent = await sendUnusedNotices(options, periods, batchSize);
  const backupsCleared = await clearUnusedBackups(pool, periods.unusedClearDays, batchSize, imageStore);
  const accountsDeleted = await deleteEmptyAccounts(pool, periods.emptyDeleteDays, batchSize);
  if (accountsDeleted > 0) await grantFreeSlots(pool, freeSlots);
  return { noticesSent, backupsCleared, accountsDeleted };
}
