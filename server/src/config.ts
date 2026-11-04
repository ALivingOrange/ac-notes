// Reads the server's settings from environment variables, and explains what's
// wrong if one is missing, so a bad deploy fails at startup with a clear message.

import { DEFAULT_LIMITS, type Limits } from './app.js';
import type { R2Config } from './imageStore.js';

export interface Config {
  port: number;
  databaseUrl: string;
  clientOrigins: string[];
  limits: Limits;
  /** Where map images are kept; without it, they are kept in Postgres. */
  r2?: R2Config;
}

/** Port for local development. Render sets PORT itself. */
const DEFAULT_PORT = 8787;

const MB = 1024 * 1024;

/**
 * The default server-wide cap when images are in R2: under the 10 GB that R2's
 * free plan allows. Postgres then holds only the small records.
 */
export const R2_TOTAL_QUOTA_BYTES = 8000 * MB;

const R2_SETTINGS = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'] as const;

export class ConfigError extends Error {
  name = 'ConfigError';
}

/** An optional setting that must be a positive number (a whole one if `whole`), or `fallback` if unset. */
function readPositive(env: Record<string, string | undefined>, name: string, fallback: number, whole = false) {
  const text = env[name]?.trim();
  if (!text) return fallback;
  const value = Number(text);
  if (!(value > 0) || (whole && !Number.isInteger(value))) {
    throw new ConfigError(`${name} must be a positive ${whole ? 'whole number' : 'number'}: ${text}`);
  }
  return value;
}

/** The R2 settings if all of them are set, undefined if none are. */
function readR2(env: Record<string, string | undefined>): R2Config | undefined {
  const missing = R2_SETTINGS.filter((name) => !env[name]?.trim());
  if (missing.length === R2_SETTINGS.length) return undefined;
  if (missing.length > 0) {
    throw new ConfigError(`To keep images in R2, also set ${missing.join(', ')} (or unset all R2_ settings).`);
  }
  const value = (name: (typeof R2_SETTINGS)[number]) => env[name]?.trim() ?? '';
  return {
    accountId: value('R2_ACCOUNT_ID'),
    accessKeyId: value('R2_ACCESS_KEY_ID'),
    secretAccessKey: value('R2_SECRET_ACCESS_KEY'),
    bucket: value('R2_BUCKET'),
  };
}

export function readConfig(env: Record<string, string | undefined>): Config {
  const missing = ['DATABASE_URL', 'CLIENT_ORIGIN'].filter((name) => !env[name]?.trim());
  if (missing.length > 0) throw new ConfigError(`Set these environment variables: ${missing.join(', ')}.`);

  const port = env.PORT?.trim() ? Number(env.PORT) : DEFAULT_PORT;
  if (!Number.isInteger(port) || port <= 0 || port > 65535) throw new ConfigError(`PORT is not a port: ${env.PORT}`);

  // "https://a.example/, http://localhost:5173" → two origins. Browsers send origins without a trailing slash.
  const clientOrigins = (env.CLIENT_ORIGIN ?? '')
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter((origin) => origin !== '');

  const r2 = readR2(env);
  const defaultTotalBytes = r2 ? R2_TOTAL_QUOTA_BYTES : DEFAULT_LIMITS.totalQuotaBytes;
  const limits: Limits = {
    ownerQuotaBytes: readPositive(env, 'OWNER_QUOTA_MB', DEFAULT_LIMITS.ownerQuotaBytes / MB) * MB,
    totalQuotaBytes: readPositive(env, 'TOTAL_QUOTA_MB', defaultTotalBytes / MB) * MB,
    keysPerHour: readPositive(env, 'KEYS_PER_HOUR', DEFAULT_LIMITS.keysPerHour, true),
    transfersAtOnce: DEFAULT_LIMITS.transfersAtOnce,
  };

  const config: Config = { port, databaseUrl: env.DATABASE_URL?.trim() ?? '', clientOrigins, limits };
  if (r2) config.r2 = r2;
  return config;
}
