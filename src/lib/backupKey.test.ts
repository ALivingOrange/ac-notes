import { describe, expect, it } from 'vitest';
import { backupKeyEnding, backupKeyLink, formatBackupKey, generateBackupKey, normalizeBackupKey } from './backupKey';

const KEY = '7KQ2M9XDA1B2C3D4E5F6G7H8J9K0MNPQ';
const FORMATTED = '7KQ2-M9XD-A1B2-C3D4-E5F6-G7H8-J9K0-MNPQ';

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

  it('are made at random: 32 Crockford base32 characters, different every time', () => {
    const keys = new Set<string>();
    for (let index = 0; index < 50; index++) {
      const key = generateBackupKey();
      expect(key).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
      expect(formatBackupKey(normalizeBackupKey(key) ?? '')).toBe(key);
      keys.add(key);
    }
    expect(keys.size).toBe(50);
  });

  it('use every character of the alphabet', () => {
    const seen = new Set(Array.from({ length: 200 }, generateBackupKey).join('').replace(/-/g, ''));
    expect([...seen].sort().join('')).toBe('0123456789ABCDEFGHJKMNPQRSTVWXYZ');
  });

  it('make a link to this app that carries the key after the #', () => {
    const location = { origin: 'https://ac-notes.example', pathname: '/app/' };
    expect(backupKeyLink(FORMATTED, location)).toBe(`https://ac-notes.example/app/#/backup-key/${FORMATTED}`);
  });
});
