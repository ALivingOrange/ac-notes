import { describe, expect, it } from 'vitest';
import { hashLoginToken, isLoginToken } from '../src/loginToken.js';

const TOKEN = '515fa88273286ffd3fef4ecc0564a740573e0be9dd537f64eb8d591be8825daf';

describe('login tokens', () => {
  it('are 64 lowercase hex characters', () => {
    expect(isLoginToken(TOKEN)).toBe(true);
    for (const input of [undefined, 42, '', TOKEN.slice(1), `${TOKEN}0`, TOKEN.toUpperCase(), TOKEN.replace('5', 'g')]) {
      expect(isLoginToken(input)).toBe(false);
    }
  });

  it('hash to the same SHA-256 digest every time', () => {
    const hash = hashLoginToken(TOKEN);
    expect(hash).toHaveLength(32);
    expect(hashLoginToken(TOKEN).equals(hash)).toBe(true);
    expect(hashLoginToken(TOKEN.replace('5', '6')).equals(hash)).toBe(false);
  });
});
