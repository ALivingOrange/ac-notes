// End-to-end encryption for online backups, with the browser's Web Crypto.
// The server only ever gets ciphertext, and nothing that can decrypt it.
//
// Two secrets can open a person's backups, and each gives two values by HKDF
// (SHA-256), so what is sent to the server can't be turned into what isn't:
//   - The password, first stretched by PBKDF2 since people choose guessable
//     ones, gives the login secret and a wrap key.
//   - The recovery code gives the recovery proof and a wrap key.
// The login secret and recovery proof go to the server, which stores their
// hashes. The wrap keys and the password and code themselves never leave the
// browser.
//
// The data key encrypts the backups: 256 random bits, kept on the server
// encrypted ("wrapped") once with each wrap key. So changing the password only
// wraps the same data key again, and never re-encrypts a backup. An account may
// also hold one old data key (see "An old data key" below).
//
// Everything is AES-256-GCM with a fresh random 96-bit IV. Each value is
// encrypted with "additional data" naming where it belongs (say, the title of
// note <id>), so a ciphertext moved to another place fails to decrypt.

import { normalizeRecoveryCode } from './recoveryCode';

/** Starts every encrypted text, so it can be told apart from plain text. "1" is the version of the format. */
export const CIPHERTEXT_PREFIX = 'e1:';

const IV_BYTES = 12;
const KEY_BITS = 256;

/** Fixed, so the same password and salt, or the same recovery code, always give the same values. */
const ACCOUNT_HKDF_SALT = 'ac-notes account v1';
const RECOVERY_HKDF_SALT = 'ac-notes recovery code v1';
const PROOF_INFO = 'proof';
const WRAP_INFO = 'key wrap';

/** How many PBKDF2 rounds new passwords get. OWASP's advice for PBKDF2 with SHA-256. */
export const KDF_ITERATIONS = 600_000;
/**
 * The rounds the app accepts, since the server says how many an account has.
 * A lower count would make the password easier to guess from the login secret,
 * and a much higher one would hang the browser.
 */
const MIN_KDF_ITERATIONS = KDF_ITERATIONS;
const MAX_KDF_ITERATIONS = 10_000_000;

const KDF_SALT_BYTES = 16;

/** Which secret wraps a copy of the data key. Part of its additional data, so the copies can't be swapped. */
export type DataKeyWrap = 'password' | 'recovery';

/** Decrypting failed: the wrong key, or a ciphertext that was changed or moved. */
export class DecryptionError extends Error {
  name = 'DecryptionError';
}

/** The salt or iterations for a password aren't ones the app accepts. */
export class KdfSettingsError extends Error {
  name = 'KdfSettingsError';
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

function utf8(text: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(text);
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Base64 of the bytes. Built in slices, since String.fromCharCode takes a limited number of arguments. */
export function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let start = 0; start < bytes.length; start += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  }
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** The login secret or recovery proof (256 bits as 64 hex characters) and wrap key that `base` gives. */
async function expandSecret(base: CryptoKey, hkdfSalt: string): Promise<{ proof: string; wrapKey: CryptoKey }> {
  const hkdf = (info: string): HkdfParams => ({
    name: 'HKDF',
    hash: 'SHA-256',
    salt: utf8(hkdfSalt),
    info: utf8(info),
  });
  const proofBits = await crypto.subtle.deriveBits(hkdf(PROOF_INFO), base, KEY_BITS);
  const wrapKey = await crypto.subtle.deriveKey(hkdf(WRAP_INFO), base, { name: 'AES-GCM', length: KEY_BITS }, false, [
    'encrypt',
    'decrypt',
  ]);
  return { proof: toHex(new Uint8Array(proofBits)), wrapKey };
}

/** A new random salt for a password, as base64. Not secret: the server keeps it, and gives it to anyone logging in. */
export function newKdfSalt(): string {
  return toBase64(crypto.getRandomValues(new Uint8Array(KDF_SALT_BYTES)));
}

/** What a password gives. */
export interface AccountSecrets {
  /** Sent to the server when logging in. */
  loginSecret: string;
  wrapKey: CryptoKey;
}

/**
 * The login secret and wrap key of a password, with the account's salt and
 * iterations. Slow on purpose. Throws a KdfSettingsError if the salt or
 * iterations, which may come from the server, aren't acceptable.
 */
export async function deriveAccountSecrets(
  password: string,
  salt: string,
  iterations: number,
): Promise<AccountSecrets> {
  if (!Number.isInteger(iterations) || iterations < MIN_KDF_ITERATIONS || iterations > MAX_KDF_ITERATIONS) {
    throw new KdfSettingsError(`Won't use ${iterations} rounds for a password.`);
  }
  let saltBytes: Uint8Array<ArrayBuffer>;
  try {
    saltBytes = fromBase64(salt);
  } catch {
    throw new KdfSettingsError('The salt for a password can’t be read.');
  }
  if (saltBytes.length !== KDF_SALT_BYTES) throw new KdfSettingsError('The salt for a password is the wrong size.');

  // The same password can be typed as different characters (é, or e and an accent).
  const passwordKey = await crypto.subtle.importKey('raw', utf8(password.normalize('NFC')), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const stretched = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: saltBytes, iterations },
    passwordKey,
    KEY_BITS,
  );
  const base = await crypto.subtle.importKey('raw', stretched, 'HKDF', false, ['deriveBits', 'deriveKey']);
  const { proof, wrapKey } = await expandSecret(base, ACCOUNT_HKDF_SALT);
  return { loginSecret: proof, wrapKey };
}

/** What a recovery code gives. */
export interface RecoverySecrets {
  /** Sent to the server to show the user has the code. */
  recoveryProof: string;
  wrapKey: CryptoKey;
}

/** The recovery proof and wrap key of a recovery code (in any form normalizeRecoveryCode accepts). */
export async function deriveRecoverySecrets(recoveryCode: string): Promise<RecoverySecrets> {
  const normalized = normalizeRecoveryCode(recoveryCode);
  if (normalized === undefined) throw new Error('Not a recovery code.');
  const base = await crypto.subtle.importKey('raw', utf8(normalized), 'HKDF', false, ['deriveBits', 'deriveKey']);
  const { proof, wrapKey } = await expandSecret(base, RECOVERY_HKDF_SALT);
  return { recoveryProof: proof, wrapKey };
}

/** IV followed by the ciphertext (which ends with GCM's 16-byte tag). */
async function encrypt(
  key: CryptoKey,
  plain: Uint8Array<ArrayBuffer>,
  place: string,
): Promise<Uint8Array<ArrayBuffer>> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const cipher = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf8(place) }, key, plain);
  const sealed = new Uint8Array(IV_BYTES + cipher.byteLength);
  sealed.set(iv);
  sealed.set(new Uint8Array(cipher), IV_BYTES);
  return sealed;
}

async function decrypt(key: CryptoKey, sealed: Uint8Array, place: string): Promise<Uint8Array<ArrayBuffer>> {
  if (sealed.length < IV_BYTES) throw new DecryptionError('The encrypted data is too short.');
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: sealed.slice(0, IV_BYTES), additionalData: utf8(place) },
      key,
      sealed.slice(IV_BYTES),
    );
    return new Uint8Array(plain);
  } catch {
    throw new DecryptionError('The encrypted data can’t be opened with this key.');
  }
}

/** Encrypted bytes as text: CIPHERTEXT_PREFIX followed by base64. */
function toCiphertext(sealed: Uint8Array): string {
  return CIPHERTEXT_PREFIX + toBase64(sealed);
}

/** The bytes in a toCiphertext() text. Throws a DecryptionError if it isn't one. */
function fromCiphertext(ciphertext: string): Uint8Array {
  if (!ciphertext.startsWith(CIPHERTEXT_PREFIX)) throw new DecryptionError('This text isn’t encrypted.');
  try {
    return fromBase64(ciphertext.slice(CIPHERTEXT_PREFIX.length));
  } catch {
    throw new DecryptionError('The encrypted text is damaged.');
  }
}

/** Encrypts `bytes` (say, a map image) for `place`. */
export function encryptBytes(key: CryptoKey, bytes: Uint8Array<ArrayBuffer>, place: string) {
  return encrypt(key, bytes, place);
}

/** Opens what encryptBytes made for the same `place`. Throws a DecryptionError otherwise. */
export function decryptBytes(key: CryptoKey, sealed: Uint8Array, place: string) {
  return decrypt(key, sealed, place);
}

/** Encrypts `text` for `place`: CIPHERTEXT_PREFIX followed by base64. */
export async function encryptText(key: CryptoKey, text: string, place: string): Promise<string> {
  return toCiphertext(await encrypt(key, utf8(text), place));
}

/** Opens what encryptText made for the same `place`. Throws a DecryptionError otherwise. */
export async function decryptText(key: CryptoKey, ciphertext: string, place: string): Promise<string> {
  const plain = await decrypt(key, fromCiphertext(ciphertext), place);
  try {
    return decoder.decode(plain);
  } catch {
    throw new DecryptionError('The encrypted text is damaged.');
  }
}

/** Turns raw key bytes into a data key that can encrypt and decrypt, but can't be read back out. */
function importDataKey(raw: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

function dataKeyPlace(wrap: DataKeyWrap): string {
  return `data key:${wrap}`;
}

/** The data key's raw bytes in a wrapped copy. The caller must zero them. */
async function openWrappedDataKey(wrapKey: CryptoKey, wrappedDataKey: string, wrap: DataKeyWrap) {
  const raw = await decrypt(wrapKey, fromCiphertext(wrappedDataKey), dataKeyPlace(wrap));
  if (raw.length !== KEY_BITS / 8) {
    raw.fill(0);
    throw new DecryptionError('The data key is damaged.');
  }
  return raw;
}

async function sealDataKey(wrapKey: CryptoKey, raw: Uint8Array<ArrayBuffer>, wrap: DataKeyWrap): Promise<string> {
  return toCiphertext(await encrypt(wrapKey, raw, dataKeyPlace(wrap)));
}

/** A new random data key, and a wrapped copy for each secret, for the server to keep. */
export async function createDataKey(
  passwordWrapKey: CryptoKey,
  recoveryWrapKey: CryptoKey,
): Promise<{ dataKey: CryptoKey; wrappedDataKey: string; recoveryWrappedDataKey: string }> {
  const raw = crypto.getRandomValues(new Uint8Array(KEY_BITS / 8));
  try {
    return {
      dataKey: await importDataKey(raw),
      wrappedDataKey: await sealDataKey(passwordWrapKey, raw, 'password'),
      recoveryWrappedDataKey: await sealDataKey(recoveryWrapKey, raw, 'recovery'),
    };
  } finally {
    raw.fill(0);
  }
}

/** The data key in a wrapped copy. Throws a DecryptionError if `wrapKey` isn't the one it was made with. */
export async function unwrapDataKey(wrapKey: CryptoKey, wrappedDataKey: string, wrap: DataKeyWrap): Promise<CryptoKey> {
  const raw = await openWrappedDataKey(wrapKey, wrappedDataKey, wrap);
  try {
    return await importDataKey(raw);
  } finally {
    raw.fill(0);
  }
}

/**
 * A wrapped copy of the same data key under another secret, for a new password
 * or recovery code. Throws a DecryptionError if `from` can't open it.
 */
export async function rewrapDataKey(
  wrappedDataKey: string,
  from: { wrapKey: CryptoKey; wrap: DataKeyWrap },
  to: { wrapKey: CryptoKey; wrap: DataKeyWrap },
): Promise<string> {
  const raw = await openWrappedDataKey(from.wrapKey, wrappedDataKey, from.wrap);
  try {
    return await sealDataKey(to.wrapKey, raw, to.wrap);
  } finally {
    raw.fill(0);
  }
}

// ---------------------------------------------------------------------------
// An old data key
//
// A paid account whose password was reset without the recovery code gets a new
// data key at once, while the backups made with the one before wait for that
// key's old recovery code. When the old code turns up, the old key is kept
// wrapped by the newest data key, so whatever opens the newest key (the
// password, or the newest recovery code) opens both, and the old code is no
// longer needed.
// ---------------------------------------------------------------------------

/** The place of an old key wrapped by the newest one. Names its number, so it can't stand in for another key. */
function oldDataKeyPlace(generation: number): string {
  return `data key:old:${generation}`;
}

/**
 * The old data key `generation`, from its copy for its recovery code, wrapped
 * by the newest data key for the server to keep. Throws a DecryptionError if
 * `recoveryWrapKey` doesn't open that copy.
 */
export async function wrapOldDataKey(
  newestKey: CryptoKey,
  recoveryWrappedDataKey: string,
  recoveryWrapKey: CryptoKey,
  generation: number,
): Promise<string> {
  const raw = await openWrappedDataKey(recoveryWrapKey, recoveryWrappedDataKey, 'recovery');
  try {
    return toCiphertext(await encrypt(newestKey, raw, oldDataKeyPlace(generation)));
  } finally {
    raw.fill(0);
  }
}

/** The old data key `generation` that wrapOldDataKey wrapped. Throws a DecryptionError if `newestKey` didn't. */
export async function unwrapOldDataKey(
  newestKey: CryptoKey,
  oldWrappedDataKey: string,
  generation: number,
): Promise<CryptoKey> {
  const raw = await decrypt(newestKey, fromCiphertext(oldWrappedDataKey), oldDataKeyPlace(generation));
  try {
    if (raw.length !== KEY_BITS / 8) throw new DecryptionError('The data key is damaged.');
    return await importDataKey(raw);
  } finally {
    raw.fill(0);
  }
}
