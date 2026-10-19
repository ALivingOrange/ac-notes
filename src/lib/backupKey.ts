// Backup keys: the secret that gives access to one person's online backups
// (see src/db/cloudSync.ts). The server makes them: 32 characters of Crockford
// base32, which leaves out the letters that are easy to misread (I, L, O, U),
// shown as 8 groups of 4, e.g. "7KQ2-M9XD-…".
//
// normalizeBackupKey and formatBackupKey are copies of the server's
// (server/src/backupKey.ts), which the app can't import. Keep the two copies
// identical; backupKey.test.ts checks that they are.

import { backupKeyHref } from './routes';

/** A normalized key: 32 characters of Crockford base32. */
const NORMALIZED_KEY = /^[0-9A-HJKMNP-TV-Z]{32}$/;

const GROUP_LENGTH = 4;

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

/** The last group of a key, for telling keys apart without showing them ("ending in WXYZ"). */
export function backupKeyEnding(key: string): string {
  return key.slice(-GROUP_LENGTH);
}

/**
 * A link that opens this app with the key, to use it on another computer.
 * The key is in the URL's fragment (after #), which browsers never send to
 * the server the app is loaded from.
 */
export function backupKeyLink(key: string, location: Pick<Location, 'origin' | 'pathname'> = window.location) {
  return location.origin + location.pathname + backupKeyHref(key);
}
