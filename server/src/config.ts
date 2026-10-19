// Reads the server's settings from environment variables, and explains what's
// wrong if one is missing, so a bad deploy fails at startup with a clear message.

export interface Config {
  port: number;
  databaseUrl: string;
  syncToken: string;
  clientOrigins: string[];
}

/** Port for local development. Render sets PORT itself. */
const DEFAULT_PORT = 8787;

/**
 * What a bearer token may look like (RFC 6750): letters, digits, and ._~+/-,
 * then any number of "=" (base64 padding, as in tokens Render generates). At
 * least 16 characters before the padding, so it can't be guessed.
 */
const TOKEN = /^[A-Za-z0-9._~+/-]{16,}=*$/;

export class ConfigError extends Error {
  name = 'ConfigError';
}

export function readConfig(env: Record<string, string | undefined>): Config {
  const missing = ['DATABASE_URL', 'SYNC_TOKEN', 'CLIENT_ORIGIN'].filter((name) => !env[name]?.trim());
  if (missing.length > 0) throw new ConfigError(`Set these environment variables: ${missing.join(', ')}.`);

  const port = env.PORT?.trim() ? Number(env.PORT) : DEFAULT_PORT;
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new ConfigError(`PORT is not a port: ${env.PORT}`);

  const syncToken = env.SYNC_TOKEN?.trim() ?? '';
  if (!TOKEN.test(syncToken)) {
    throw new ConfigError(
      'SYNC_TOKEN must be at least 16 letters, digits, or ._~+/- characters. Make one with: openssl rand -hex 24',
    );
  }

  // "https://a.example/, http://localhost:5173" → two origins. Browsers send origins without a trailing slash.
  const clientOrigins = (env.CLIENT_ORIGIN ?? '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter((origin) => origin !== '');

  return { port, databaseUrl: env.DATABASE_URL?.trim() ?? '', syncToken, clientOrigins };
}
