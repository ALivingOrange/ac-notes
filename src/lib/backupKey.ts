// What is left of backup keys until the online backup code moves to accounts.
// A key is the same thing as a recovery code (recoveryCode.ts).

import { formatRecoveryCode, generateRecoveryCode, normalizeRecoveryCode } from './recoveryCode';
import { backupKeyHref } from './routes';

export const generateBackupKey = generateRecoveryCode;
export const normalizeBackupKey = normalizeRecoveryCode;
export const formatBackupKey = formatRecoveryCode;

/** The last group of a key, for telling keys apart without showing them ("ending in WXYZ"). */
export function backupKeyEnding(key: string): string {
  return key.slice(-4);
}

/**
 * A link that opens this app with the key, to use it on another computer.
 * The key is in the URL's fragment (after #), which browsers never send to
 * the server the app is loaded from.
 */
export function backupKeyLink(key: string, location: Pick<Location, 'origin' | 'pathname'> = window.location) {
  return location.origin + location.pathname + backupKeyHref(key);
}
