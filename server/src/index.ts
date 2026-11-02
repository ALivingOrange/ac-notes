// Starts the online backup server: reads the settings, creates or updates the
// tables if needed, and listens for requests. See app.ts for the routes.

import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { ConfigError, readConfig, type Config } from './config.js';
import { createPool } from './db.js';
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

if (!config.email) console.warn('EMAIL_RELAY_URL is not set: emails are printed here instead of sent.');
const mailer = config.email ? relayMailer(config.email.relayUrl, config.email.relaySecret) : consoleMailer;

const app = createApp({
  pool,
  clientOrigins: config.clientOrigins,
  mailer,
  appUrl: config.appUrl,
  limits: config.limits,
});
const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  console.log(`AC Notes server listening on port ${info.port}, for ${config.clientOrigins.join(', ')}`);
});

// Render sends SIGTERM before it stops or replaces the server.
process.on('SIGTERM', () => {
  server.close(() => {
    void pool.end().then(() => process.exit(0));
  });
});
