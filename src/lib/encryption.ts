// End-to-end encryption for online backups, with the browser's Web Crypto.
// The server only ever gets ciphertext, and nothing that can decrypt it.
//
// Two values come from the backup key, by HKDF (SHA-256):
//   - the login token, which is sent to the server instead of the key (the
//     server stores its hash, and it can't be turned back into the key);
//   - the wrap key, which never leaves the browser.
// The wrap key encrypts the data key: 256 random bits made with the backup
// key, kept on the server in encrypted form ("wrapped"). The data key
// encrypts the backups. The data key is a separate step so that, later,
// other secrets (a password) can unlock it too without re-encrypting the
// backups.
//
// Everything is AES-256-GCM with a fresh random 96-bit IV. Each value is
// encrypted with "additional data" naming where it belongs (say, the title of
// note <id>), so a ciphertext moved to another place fails to decrypt.

import { normalizeBackupKey } from './backupKey';

/** Starts every encrypted text, so it can be told apart from plain text. "1" is the version of the format. */
export const CIPHERTEXT_PREFIX = 'e1:';

const IV_BYTES = 12;
const KEY_BITS = 256;

/** Fixed, so the same backup key always gives the same login token and wrap key. */
const HKDF_SALT = 'ac-notes backup key v1';
const LOGIN_INFO = 'login';
const WRAP_INFO = 'key wrap';
const DATA_KEY_PLACE = 'data key';

/** Decrypting failed: the wrong key, or a ciphertext that was changed or moved. */
export class DecryptionError extends Error {
  name = 'DecryptionError';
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

/** What the backup key gives: the login token for the server, and the wrap key for the data key. */
export interface BackupKeySecrets {
  /** 64 hex characters. Sent as "Authorization: Bearer <token>". */
  loginToken: string;
  wrapKey: CryptoKey;
}

/** The login token and wrap key of a backup key (in any form normalizeBackupKey accepts). */
export async function deriveBackupKeySecrets(backupKey: string): Promise<BackupKeySecrets> {
  const normalized = normalizeBackupKey(backupKey);
  if (normalized === undefined) throw new Error('Not a backup key.');
  const base = await crypto.subtle.importKey('raw', utf8(normalized), 'HKDF', false, ['deriveBits', 'deriveKey']);
  const hkdf = (info: string): HkdfParams => ({ name: 'HKDF', hash: 'SHA-256', salt: utf8(HKDF_SALT), info: utf8(info) });

  const loginBits = await crypto.subtle.deriveBits(hkdf(LOGIN_INFO), base, KEY_BITS);
  const wrapKey = await crypto.subtle.deriveKey(hkdf(WRAP_INFO), base, { name: 'AES-GCM', length: KEY_BITS }, false, [
    'encrypt',
    'decrypt',
  ]);
  return { loginToken: toHex(new Uint8Array(loginBits)), wrapKey };
}

/** IV followed by the ciphertext (which ends with GCM's 16-byte tag). */
async function encrypt(key: CryptoKey, plain: Uint8Array<ArrayBuffer>, place: string): Promise<Uint8Array<ArrayBuffer>> {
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

/** A new random data key, and its wrapped form (encrypted with `wrapKey`) for the server to keep. */
export async function createDataKey(wrapKey: CryptoKey): Promise<{ dataKey: CryptoKey; wrappedDataKey: string }> {
  const raw = crypto.getRandomValues(new Uint8Array(KEY_BITS / 8));
  try {
    const wrappedDataKey = toCiphertext(await encrypt(wrapKey, raw, DATA_KEY_PLACE));
    return { dataKey: await importDataKey(raw), wrappedDataKey };
  } finally {
    raw.fill(0);
  }
}

/** The data key in `wrappedDataKey`. Throws a DecryptionError if `wrapKey` isn't the one it was made with. */
export async function unwrapDataKey(wrapKey: CryptoKey, wrappedDataKey: string): Promise<CryptoKey> {
  const raw = await decrypt(wrapKey, fromCiphertext(wrappedDataKey), DATA_KEY_PLACE);
  try {
    if (raw.length !== KEY_BITS / 8) throw new DecryptionError('The data key is damaged.');
    return await importDataKey(raw);
  } finally {
    raw.fill(0);
  }
}
