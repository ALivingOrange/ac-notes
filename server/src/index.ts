// Starts the online backup server: reads the settings, creates or updates the
// tables if needed, and listens for requests. See app.ts for the routes.

import { serve } from '@hono/node-server';
import { createApp } from './app.js';
import { ConfigError, readConfig, type Config } from './config.js';
import { createPool, sweepOrphans } from './db.js';
import { createR2Store } from './imageStore.js';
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

const app = createApp({ pool, imageStore, clientOrigins: config.clientOrigins, limits: config.limits });
const server = serve({ fetch: app.fetch, port: config.port }, (info) => {
  const images = imageStore ? `R2 bucket ${config.r2?.bucket}` : 'Postgres';
  console.log(`AC Notes server listening on port ${info.port}, for ${config.clientOrigins.join(', ')}; images in ${images}`);
});

// Render sends SIGTERM before it stops or replaces the server.
process.on('SIGTERM', () => {
  server.close(() => {
    void pool.end().then(() => process.exit(0));
  });
});
