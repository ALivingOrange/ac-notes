// Starts the online backup server: reads the settings, creates or updates the
// tables if needed, and listens for requests. See app.ts for the routes.

import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { cleanUpAccounts, cleanupScheduler } from './cleanup.js';
import { ConfigError, readConfig, type Config } from './config.js';
import { createPool, grantFreeSlots, purgeDueBackups, sweepOrphans } from './db.js';
import { createR2Store } from './imageStore.js';
import { consoleMailer, relayMailer } from './mailer.js';
import { migrate } from './migrate.js';

/** The settings, or exits with a message saying which one is wrong. */
function loadConfig(): Config {
  try {
    return readConfig(process.env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}

const config = loadConfig();
const pool = createPool(config.databaseUrl);
await migrate(pool);
const imageStore = config.r2 && createR2Store(config.r2);

if (imageStore) {
  // Render's free plan restarts the server often, so a sweep on each start is enough. Not awaited: the
  // server can answer requests meanwhile.
  void sweepOrphans(pool, imageStore).then(
    (count) => count > 0 && console.log(`Deleted ${count} unused images from R2.`),
    (error: unknown) => console.error('Could not sweep unused images from R2:', error),
  );
}

// Backups whose date came while the server was asleep. Not awaited, for the same reason.
void purgeDueBackups(pool, imageStore).then(
  (count) => count > 0 && console.log(`Deleted the backups of ${count} accounts, after their wait ran out.`),
  (error: unknown) => console.error('Could not delete backups whose wait ran out:', error),
);

// Slots that came free while the server was down, or because FREE_SLOTS was raised. Not awaited either.
void grantFreeSlots(pool, config.limits.freeSlots).then(
  (count) => count > 0 && console.log(`Gave ${count} waiting accounts a slot of online storage.`),
  (error: unknown) => console.error('Could not give waiting accounts their slots:', error),
);

const mailer = config.email ? relayMailer(config.email.relayUrl, config.email.relaySecret) : consoleMailer;

// Free accounts left unused (see cleanup.ts): now, and then after a request once a day has passed. Not awaited either.
const cleanUpIfDue = cleanupScheduler(async () => {
  const { noticesSent, backupsCleared, accountsDeleted } = await cleanUpAccounts({
    pool,
    imageStore,
    mailer,
    appUrl: config.appUrl,
    emailsPerDay: config.limits.emailsPerDay,
    freeSlots: config.limits.freeSlots,
  });
  if (noticesSent + backupsCleared + accountsDeleted === 0) return;
  console.log(
    `Cleaned up unused accounts: emailed ${noticesSent}, cleared the backups of ${backupsCleared}, ` +
      `deleted ${accountsDeleted} with no backups.`,
  );
});
cleanUpIfDue();
const app = createApp({
  pool,
  imageStore,
  clientOrigins: config.clientOrigins,
  mailer,
  appUrl: config.appUrl,
  limits: config.limits,
  afterRequest: cleanUpIfDue,
});
const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  const images = imageStore ? `R2 bucket ${config.r2?.bucket}` : 'Postgres';
  console.log(
    `AC Notes server listening on port ${info.port}, for ${config.clientOrigins.join(', ')}; images in ${images}`,
  );
  if (!config.email) console.log('No email relay is set, so emails will be printed here.');
});

// Render sends SIGTERM before it stops or replaces the server.
process.on('SIGTERM', () => {
  server.close(() => {
    void pool.end().then(() => process.exit(0));
  });
});
