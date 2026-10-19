import { describe, expect, it } from 'vitest';
// The server's copy, as text: the app can't run it (it needs Node), but it can compare it.
import serverSource from '../../server/src/backupKey.ts?raw';
import { backupKeyEnding, backupKeyLink, formatBackupKey, normalizeBackupKey } from './backupKey';
import appSource from './backupKey.ts?raw';

const KEY = '7KQ2M9XDA1B2C3D4E5F6G7H8J9K0MNPQ';
const FORMATTED = '7KQ2-M9XD-A1B2-C3D4-E5F6-G7H8-J9K0-MNPQ';

/** The source of a top-level declaration, from its first line to the end of the statement. */
function declaration(source: string, start: string): string {
  const from = source.indexOf(start);
  if (from === -1) throw new Error(`not found: ${start}`);
  const end = start.startsWith('export function') ? source.indexOf('\n}\n', from) + 3 : source.indexOf(';\n', from) + 2;
  return source.slice(from, end);
}

describe('backup keys in the app', () => {
  it('are shown as 8 groups of 4', () => {
    expect(formatBackupKey(KEY)).toBe(FORMATTED);
    expect(backupKeyEnding(FORMATTED)).toBe('MNPQ');
  });

  it('can be typed loosely', () => {
    expect(normalizeBackupKey(FORMATTED)).toBe(KEY);
    expect(normalizeBackupKey(` ${FORMATTED.toLowerCase().replace(/-/g, ' ')}\n`)).toBe(KEY);
    expect(normalizeBackupKey(KEY.replace(/0/g, 'o').replace(/1/g, 'I'))).toBe(KEY);
    expect(normalizeBackupKey(KEY.replace(/1/g, 'L'))).toBe(KEY);
    for (const input of ['', 'hello', KEY.slice(1), `${KEY}0`, KEY.replace('7', 'U')]) {
      expect(normalizeBackupKey(input)).toBeUndefined();
    }
  });

  it('match the server’s copy of the code', () => {
    for (const start of [
      'const NORMALIZED_KEY =',
      'const GROUP_LENGTH =',
      'export function normalizeBackupKey(',
      'export function formatBackupKey(',
    ]) {
      expect(declaration(appSource, start)).toBe(declaration(serverSource, start));
    }
  });

  it('make a link to this app that carries the key after the #', () => {
    const location = { origin: 'https://ac-notes.example', pathname: '/app/' };
    expect(backupKeyLink(FORMATTED, location)).toBe(`https://ac-notes.example/app/#/backup-key/${FORMATTED}`);
  });
});
