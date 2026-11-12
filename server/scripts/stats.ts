// `npm run stats`: prints how full the server is, for its owner. Reads
// DATABASE_URL (and the limits, such as FREE_SLOTS) from the environment or
// from .env, as `npm run dev` does. Prints counts only: never a username, an
// email, or anything a user wrote.

import { CLEANUP_PERIODS } from '../src/app.js';
import { ConfigError, readLimits, readR2 } from '../src/config.js';
import { createPool, getServerStats } from '../src/db.js';

const MB = 1024 * 1024;

function megabytes(bytes: number): string {
  return `${(bytes / MB).toFixed(1)} MB`;
}

const databaseUrl = process.env.DATABASE_URL?.trim();
if (!databaseUrl) {
  console.error('Set DATABASE_URL (in the environment or in .env) to the database to count.');
  process.exit(1);
}

let freeSlots: number;
try {
  freeSlots = readLimits(process.env, readR2(process.env) !== undefined).freeSlots;
} catch (error) {
  if (!(error instanceof ConfigError)) throw error;
  console.error(error.message);
  process.exit(1);
}

const pool = createPool(databaseUrl);
try {
  const stats = await getServerStats(pool, CLEANUP_PERIODS);
  const lines: [string, string | number][] = [
    ['Accounts', stats.accounts],
    ['Confirmed accounts', stats.confirmedAccounts],
    // FREE_SLOTS as set where this runs; set it as on the server to compare.
    ['Slots used / total', `${stats.slotsUsed} / ${freeSlots}`],
    ['Waiting for a slot', stats.waitingAccounts],
    ['Locked accounts', stats.lockedAccounts],
    ['Paid accounts', stats.paidAccounts],
    ['Unused, to be emailed', stats.noticeDueAccounts],
    ['Emailed, backups to be cleared', stats.noticedAccounts],
    ['No backups, to be deleted', stats.deletionDueAccounts],
    ['Campaigns', stats.campaigns],
    ['In Postgres', megabytes(stats.postgresBytes)],
    ['In R2', megabytes(stats.imageStoreBytes)],
    ['Emails in the last 24 hours', stats.emailsLastDay],
    ['Oldest last upload (with a slot)', stats.oldestLastUsedAt?.toISOString() ?? 'none'],
  ];
  const width = Math.max(...lines.map(([label]) => label.length));
  for (const [label, value] of lines) console.log(`${label.padEnd(width)}  ${value}`);
} finally {
  await pool.end();
}
