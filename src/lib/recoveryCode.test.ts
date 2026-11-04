import { describe, expect, it } from 'vitest';
import { formatRecoveryCode, generateRecoveryCode, normalizeRecoveryCode } from './recoveryCode';

const CODE = '7KQ2M9XDA1B2C3D4E5F6G7H8J9K0MNPQ';
const FORMATTED = '7KQ2-M9XD-A1B2-C3D4-E5F6-G7H8-J9K0-MNPQ';

describe('recovery codes', () => {
  it('are shown as 8 groups of 4', () => {
    expect(formatRecoveryCode(CODE)).toBe(FORMATTED);
  });

  it('can be typed loosely', () => {
    expect(normalizeRecoveryCode(FORMATTED)).toBe(CODE);
    expect(normalizeRecoveryCode(` ${FORMATTED.toLowerCase().replace(/-/g, ' ')}\n`)).toBe(CODE);
    expect(normalizeRecoveryCode(CODE.replace(/0/g, 'o').replace(/1/g, 'I'))).toBe(CODE);
    expect(normalizeRecoveryCode(CODE.replace(/1/g, 'L'))).toBe(CODE);
    for (const input of ['', 'hello', CODE.slice(1), `${CODE}0`, CODE.replace('7', 'U')]) {
      expect(normalizeRecoveryCode(input)).toBeUndefined();
    }
  });

  it('are made at random: 32 Crockford base32 characters, different every time', () => {
    const codes = new Set<string>();
    for (let index = 0; index < 50; index++) {
      const code = generateRecoveryCode();
      expect(code).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
      expect(formatRecoveryCode(normalizeRecoveryCode(code) ?? '')).toBe(code);
      codes.add(code);
    }
    expect(codes.size).toBe(50);
  });

  it('use every character of the alphabet', () => {
    const seen = new Set(Array.from({ length: 200 }, generateRecoveryCode).join('').replace(/-/g, ''));
    expect([...seen].sort().join('')).toBe('0123456789ABCDEFGHJKMNPQRSTVWXYZ');
  });
});
