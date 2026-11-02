// Reads the server's settings from environment variables, and explains what's
// wrong if one is missing, so a bad deploy fails at startup with a clear message.

import { DEFAULT_LIMITS, type Limits } from './app.js';

export interface Config {
  port: number;
  databaseUrl: string;
  clientOrigins: string[];
  /** Where the app is, for the links in emails. */
  appUrl: string;
  /** How to send email: through the Apps Script relay, or printed to the console if EMAIL_RELAY_URL is unset. */
  email: { relayUrl: string; relaySecret: string } | undefined;
  limits: Limits;
}

/** Port for local development. Render sets PORT itself. */
const DEFAULT_PORT = 8787;

const MB = 1024 * 1024;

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

  // The links in emails point at APP_URL, else at the first origin the app is served from.
  const appUrl = (env.APP_URL?.trim() || clientOrigins[0] || '').replace(/\/+$/, '');

  const relayUrl = env.EMAIL_RELAY_URL?.trim();
  const relaySecret = env.EMAIL_RELAY_SECRET?.trim();
  if (relayUrl && !relaySecret) throw new ConfigError('Set EMAIL_RELAY_SECRET to the email relay’s SECRET.');
  const email = relayUrl && relaySecret ? { relayUrl, relaySecret } : undefined;

  const limits: Limits = {
    ownerQuotaBytes: readPositive(env, 'OWNER_QUOTA_MB', DEFAULT_LIMITS.ownerQuotaBytes / MB) * MB,
    totalQuotaBytes: readPositive(env, 'TOTAL_QUOTA_MB', DEFAULT_LIMITS.totalQuotaBytes / MB) * MB,
    signupsPerHour: readPositive(env, 'SIGNUPS_PER_HOUR', DEFAULT_LIMITS.signupsPerHour, true),
    emailsPerDay: readPositive(env, 'EMAILS_PER_DAY', DEFAULT_LIMITS.emailsPerDay, true),
  };

  return { port, databaseUrl: env.DATABASE_URL?.trim() ?? '', clientOrigins, appUrl, email, limits };
}
