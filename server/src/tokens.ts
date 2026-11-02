// Tokens: the random secrets the server hands out. A session token is what the
// app sends with each request after logging in; email tokens are in the links
// that confirm an email address or reset a password. The server stores only
// their hashes, so a copy of the database can't be used to log in.

import { createHash, randomBytes } from 'node:crypto';

/** 32 random bytes = 256 bits, written as 43 characters of base64url. */
const TOKEN_BYTES = 32;

const TOKEN = /^[A-Za-z0-9_-]{43}$/;

/** A new random token, safe to put in a URL. */
export function generateToken(): string {
  return randomBytes(TOKEN_BYTES).toString('base64url');
}

/** Whether `text` could be a token from generateToken (it may still be unknown). */
export function isToken(text: string): boolean {
  return TOKEN.test(text);
}

/**
 * The SHA-256 digest of a token, which is what the database stores.
 * There is no salt and no slow hash (like scrypt) on purpose: those protect
 * passwords people choose, which can be guessed. A token is 256 random bits,
 * so guessing one is hopeless however fast the hash is, and a hash that always
 * gives the same digest lets the server find the token's row with an index.
 */
export function hashToken(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}
