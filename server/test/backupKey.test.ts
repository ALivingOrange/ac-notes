import { describe, expect, it } from 'vitest';
import { formatBackupKey, generateBackupKey, hashBackupKey, normalizeBackupKey } from '../src/backupKey.js';

/** A fixed normalized key, for checks that need the same input every time. */
const KEY = '7KQ2M9XDA1B2C3D4E5F6G7H8J9K0MNPQ';

describe('backup keys', () => {
  it('are 32 Crockford base32 characters, different every time', () => {
    const keys = new Set<string>();
    for (let index = 0; index < 50; index++) {
      const key = generateBackupKey();
      expect(key).toMatch(/^[0-9A-HJKMNP-TV-Z]{32}$/);
      expect(normalizeBackupKey(key)).toBe(key);
      keys.add(key);
    }
    expect(keys.size).toBe(50);
  });

  it('use every character of the alphabet', () => {
    const seen = new Set(Array.from({ length: 200 }, generateBackupKey).join(''));
    expect([...seen].sort().join('')).toBe('0123456789ABCDEFGHJKMNPQRSTVWXYZ');
  });

  it('are shown as 8 groups of 4', () => {
    expect(formatBackupKey(KEY)).toBe('7KQ2-M9XD-A1B2-C3D4-E5F6-G7H8-J9K0-MNPQ');
  });

  it('can be typed loosely', () => {
    const formatted = formatBackupKey(KEY);
    expect(normalizeBackupKey(formatted)).toBe(KEY);
    expect(normalizeBackupKey(formatted.toLowerCase())).toBe(KEY);
    expect(normalizeBackupKey(` ${formatted.replace(/-/g, ' ')}\n`)).toBe(KEY);
    // O is read as zero, and I and L as one.
    expect(normalizeBackupKey(KEY.replace(/0/g, 'O').replace(/1/g, 'i'))).toBe(KEY);
    expect(normalizeBackupKey(KEY.replace(/1/g, 'l'))).toBe(KEY);
  });

  it('refuse text that isn’t a key', () => {
    for (const input of ['', 'hello', KEY.slice(1), `${KEY}0`, KEY.replace('7', 'U'), KEY.replace('7', '*')]) {
      expect(normalizeBackupKey(input)).toBeUndefined();
    }
  });

  it('hash to the same SHA-256 digest every time', () => {
    const hash = hashBackupKey(KEY);
    expect(hash).toHaveLength(32);
    expect(hashBackupKey(KEY).equals(hash)).toBe(true);
    expect(hashBackupKey(generateBackupKey()).equals(hash)).toBe(false);
  });
});
