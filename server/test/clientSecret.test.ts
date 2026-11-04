import { describe, expect, it } from 'vitest';
import { clientSecretMatches, hashClientSecret, isClientSecret } from '../src/clientSecret.js';

const SECRET = '5'.repeat(64);

describe('client secrets', () => {
  it('are 64 lowercase hex characters', () => {
    expect(isClientSecret(SECRET)).toBe(true);
    for (const input of ['', 'hello', '5'.repeat(63), '5'.repeat(65), 'A'.repeat(64), undefined, 5, null]) {
      expect(isClientSecret(input)).toBe(false);
    }
  });

  it('are stored as a SHA-256 digest, which only matches the same secret', () => {
    const hash = hashClientSecret(SECRET);
    expect(hash).toHaveLength(32);
    expect(clientSecretMatches(SECRET, hash)).toBe(true);
    expect(clientSecretMatches(SECRET.replace('5', '6'), hash)).toBe(false);
  });
});
