// Backup keys: the secret that gives access to one person's online backups.
// A key is 160 random bits written in Crockford base32, which leaves out the
// letters that are easy to misread (I, L, O, U): 32 characters, shown as
// 8 groups of 4, e.g. "7KQ2-M9XD-…". The server stores only a hash of it.
//
// normalizeBackupKey and formatBackupKey are repeated in the app
// (src/lib/backupKey.ts), which can't import this file. Keep the two copies
// identical.

import { createHash, randomBytes } from 'node:crypto';

/** Crockford base32: the digits and the letters, without I, L, O, and U. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 20 random bytes = 160 bits = exactly 32 base32 characters. */
const KEY_BYTES = 20;

/** A normalized key: 32 characters of the alphabet above. */
const NORMALIZED_KEY = /^[0-9A-HJKMNP-TV-Z]{32}$/;

const GROUP_LENGTH = 4;

/** Writes bytes in base32, 5 bits per character, most significant bits first. */
function toBase32(bytes: Uint8Array): string {
  let text = '';
  let value = 0; // bits read but not written yet
  let bitCount = 0;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bitCount += 8;
    while (bitCount >= 5) {
      bitCount -= 5;
      text += ALPHABET[(value >> bitCount) & 31];
    }
    value &= (1 << bitCount) - 1; // keep only the bits not written yet
  }
  if (bitCount > 0) text += ALPHABET[(value << (5 - bitCount)) & 31];
  return text;
}

/** A new random key, normalized (see normalizeBackupKey). */
export function generateBackupKey(): string {
  return toBase32(randomBytes(KEY_BYTES));
}

/**
 * The key in its stored form, from however the user typed or pasted it:
 * uppercased, without spaces or hyphens, with O read as 0 and I or L as 1.
 * Undefined if it isn't a key at all.
 */
export function normalizeBackupKey(input: string): string | undefined {
  const key = input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return NORMALIZED_KEY.test(key) ? key : undefined;
}

/** "7KQ2M9XD…" → "7KQ2-M9XD-…" (8 groups of 4), the form shown to the user. */
export function formatBackupKey(normalized: string): string {
  const groups: string[] = [];
  for (let start = 0; start < normalized.length; start += GROUP_LENGTH) {
    groups.push(normalized.slice(start, start + GROUP_LENGTH));
  }
  return groups.join('-');
}

/**
 * The SHA-256 digest of a normalized key, which is what the database stores.
 * There is no salt and no slow hash (like bcrypt) on purpose: those protect
 * passwords people choose, which can be guessed. A key is 160 random bits, so
 * guessing one is hopeless however fast the hash is, and a hash that always
 * gives the same digest lets the server find the key's owner with an index.
 */
export function hashBackupKey(normalized: string): Buffer {
  return createHash('sha256').update(normalized).digest();
}
