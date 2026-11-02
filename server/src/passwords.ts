// Passwords: the rules for choosing one, and how they are stored.
//
// A password is never stored, only a scrypt hash of it. scrypt is slow on
// purpose and needs a lot of memory, so someone with a copy of the database
// can try only a few guesses a second per account, instead of billions. Each
// hash has its own random salt, so two people with the same password get
// different hashes, and a guess has to be tried against each account alone.
//
// A stored hash looks like "scrypt$32768$8$1$<salt>$<hash>" (base64). The
// cost settings are part of it, so they can be raised later without breaking
// the passwords stored before.

import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';

/** CPU and memory cost: 2^15 with r = 8 takes 32 MB and about 0.1 s. */
const COST = 2 ** 15;
const BLOCK_SIZE = 8;
const PARALLELISM = 1;
const SALT_BYTES = 16;
const HASH_BYTES = 32;

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 200;

function scryptHash(password: string, salt: Buffer, options: ScryptOptions, length: number): Promise<Buffer> {
  // Node refuses to use more than 32 MB unless told it may; 128 × N × r is what scrypt needs.
  const maxmem = 256 * (options.N ?? COST) * (options.r ?? BLOCK_SIZE);
  return new Promise((resolve, reject) => {
    scrypt(password.normalize('NFC'), salt, length, { ...options, maxmem }, (error, hash) =>
      error ? reject(error) : resolve(hash),
    );
  });
}

/** The text to store for `password`. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const hash = await scryptHash(password, salt, { N: COST, r: BLOCK_SIZE, p: PARALLELISM }, HASH_BYTES);
  return ['scrypt', COST, BLOCK_SIZE, PARALLELISM, salt.toString('base64'), hash.toString('base64')].join('$');
}

/** Whether `password` is the one `stored` (from hashPassword) was made from. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, n, r, p, salt, hash] = stored.split('$');
  if (scheme !== 'scrypt' || salt === undefined || hash === undefined) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = await scryptHash(
    password,
    Buffer.from(salt, 'base64'),
    { N: Number(n), r: Number(r), p: Number(p) },
    expected.length,
  );
  // Compares every byte, so how long it takes doesn't tell how much of a guess was right.
  return timingSafeEqual(actual, expected);
}

/**
 * A hash of a password nobody has. Logging in as someone who doesn't exist
 * still checks the password against it, so the answer takes as long as for a
 * real account, and the time doesn't tell which usernames exist.
 */
export const DUMMY_HASH = await hashPassword(randomBytes(SALT_BYTES).toString('base64'));

/**
 * Why `password` can't be used, or undefined if it can. Length is the only
 * rule besides not being the username: rules like "a digit and a symbol" make
 * people pick passwords that are easy to guess and hard to remember.
 */
export function passwordProblem(password: string, username: string): string | undefined {
  if (password.length < MIN_PASSWORD_LENGTH) return `Use at least ${MIN_PASSWORD_LENGTH} characters for your password.`;
  if (password.length > MAX_PASSWORD_LENGTH) return `Use at most ${MAX_PASSWORD_LENGTH} characters for your password.`;
  if (password.toLowerCase() === username.toLowerCase()) return 'Your password can’t be your username.';
  return undefined;
}
