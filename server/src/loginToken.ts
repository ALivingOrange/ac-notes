// Login tokens: what the app sends to show it has a backup key. The app makes
// backup keys itself and never sends them: it sends a token derived from the
// key (HKDF, in the app's src/lib/encryption.ts), as
// "Authorization: Bearer <token>". The same key also gives the app the key
// that encrypts its backups, which the token can't be turned back into, so
// the server can't decrypt anything it stores.

import { createHash } from 'node:crypto';

/** 256 bits as lowercase hex, the way the app writes it. */
const LOGIN_TOKEN = /^[0-9a-f]{64}$/;

export function isLoginToken(value: unknown): value is string {
  return typeof value === 'string' && LOGIN_TOKEN.test(value);
}

/**
 * The SHA-256 digest of a token, which is what the database stores. There is
 * no salt and no slow hash (like bcrypt) on purpose: those protect passwords
 * people choose, which can be guessed. A token comes from 160 random bits, so
 * guessing one is hopeless however fast the hash is, and a hash that always
 * gives the same digest lets the server find the token's owner with an index.
 */
export function hashLoginToken(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}
