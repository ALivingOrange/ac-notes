// Client secrets: what the app sends to show it has a password or a recovery
// code. It sends neither of those: it derives a login secret from the password
// and a proof from the code (HKDF, in the app's src/lib/encryption.ts). The same
// password and code also give the app the keys that open its backups, which
// these values can't be turned into, so the server can't decrypt anything it
// stores.

import { createHash, timingSafeEqual } from 'node:crypto';

/** 256 bits as lowercase hex, the way the app writes it. */
const CLIENT_SECRET = /^[0-9a-f]{64}$/;

export function isClientSecret(value: unknown): value is string {
  return typeof value === 'string' && CLIENT_SECRET.test(value);
}

/**
 * The SHA-256 digest of a secret, which is what the database stores. There is
 * no salt and no slow hash (like scrypt) on purpose. A recovery proof comes from
 * 160 random bits, which can't be guessed. A login secret comes from a password
 * that can be, but the app has already put it through a slow hash with a salt,
 * so each guess costs that much however fast this one is. A slow hash here
 * wouldn't add to that, since the wrapped data key in the same row offers the
 * same test of a guess, and it would take memory the server doesn't have.
 */
export function hashClientSecret(secret: string): Buffer {
  return createHash('sha256').update(secret).digest();
}

/** Whether `secret` is the one `stored` (from hashClientSecret) came from. Takes the same time wherever they differ. */
export function clientSecretMatches(secret: string, stored: Buffer): boolean {
  return timingSafeEqual(hashClientSecret(secret), stored);
}
