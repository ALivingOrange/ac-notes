// Recovery codes: the one way, besides the password, to open a person's online
// backups (see src/db/cloudSync.ts and src/lib/encryption.ts). The app makes
// them, shows them once, and never sends or stores them: 160 random bits as
// 32 characters of Crockford base32, which leaves out the letters that are
// easy to misread (I, L, O, U), shown as 8 groups of 4, e.g. "7KQ2-M9XD-…".

/** Crockford base32: the digits and the letters, without I, L, O, and U. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 20 random bytes = 160 bits = exactly 32 base32 characters. */
const CODE_BYTES = 20;

/** A normalized code: 32 characters of Crockford base32. */
const NORMALIZED_CODE = /^[0-9A-HJKMNP-TV-Z]{32}$/;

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

/** A new random code, formatted (see formatRecoveryCode). */
export function generateRecoveryCode(): string {
  return formatRecoveryCode(toBase32(crypto.getRandomValues(new Uint8Array(CODE_BYTES))));
}

/**
 * The code in its normal form, from however the user typed or pasted it:
 * uppercased, without spaces or hyphens, with O read as 0 and I or L as 1.
 * Undefined if it isn't a code at all.
 */
export function normalizeRecoveryCode(input: string): string | undefined {
  const code = input.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return NORMALIZED_CODE.test(code) ? code : undefined;
}

/** "7KQ2M9XD…" → "7KQ2-M9XD-…" (8 groups of 4), the form shown to the user. */
export function formatRecoveryCode(normalized: string): string {
  const groups: string[] = [];
  for (let start = 0; start < normalized.length; start += GROUP_LENGTH) {
    groups.push(normalized.slice(start, start + GROUP_LENGTH));
  }
  return groups.join('-');
}
