import { describe, expect, it } from 'vitest';
import { emailProblem, usernameProblem } from '../src/accounts.js';
import { hashPassword, passwordProblem, verifyPassword } from '../src/passwords.js';
import { generateToken, hashToken, isToken } from '../src/tokens.js';

describe('passwords', () => {
  it('hash differently every time, and verify only the right password', async () => {
    const first = await hashPassword('correct horse battery');
    const second = await hashPassword('correct horse battery');
    expect(first).not.toBe(second); // a new salt each time
    expect(await verifyPassword('correct horse battery', first)).toBe(true);
    expect(await verifyPassword('correct horse battery', second)).toBe(true);
    expect(await verifyPassword('correct horse batter', first)).toBe(false);
    expect(await verifyPassword('', first)).toBe(false);
  });

  it('verify hashes made with other cost settings', async () => {
    // As if the cost had been lower when this password was stored: "scrypt$1024$8$1$…".
    const stored = await hashPassword('correct horse battery');
    const [, , , , salt] = stored.split('$');
    const { scryptSync } = await import('node:crypto');
    const cheap = scryptSync('correct horse battery', Buffer.from(salt ?? '', 'base64'), 32, { N: 1024, r: 8, p: 1 });
    const old = `scrypt$1024$8$1$${salt}$${cheap.toString('base64')}`;
    expect(await verifyPassword('correct horse battery', old)).toBe(true);
    expect(await verifyPassword('wrong', old)).toBe(false);
  });

  it('treat the same text typed two ways in Unicode as the same password', async () => {
    const composed = 'café au lait';
    const decomposed = 'café au lait';
    expect(await verifyPassword(decomposed, await hashPassword(composed))).toBe(true);
  });

  it('refuse stored text that isn’t a hash', async () => {
    expect(await verifyPassword('anything', 'plain text')).toBe(false);
  });

  it('need 8 to 200 characters, other than the username', () => {
    expect(passwordProblem('1234567', 'volo')).toBe('Use at least 8 characters for your password.');
    expect(passwordProblem('12345678', 'volo')).toBeUndefined();
    expect(passwordProblem('x'.repeat(200), 'volo')).toBeUndefined();
    expect(passwordProblem('x'.repeat(201), 'volo')).toBe('Use at most 200 characters for your password.');
    expect(passwordProblem('Volothamp', 'volothamp')).toBe('Your password can’t be your username.');
  });
});

describe('usernames and emails', () => {
  it('allow 3 to 30 letters, digits, _ and -', () => {
    for (const name of ['abc', 'Volo_the-Bard', 'x'.repeat(30), '123']) expect(usernameProblem(name)).toBeUndefined();
    for (const name of ['ab', 'x'.repeat(31), 'two words', 'émile', 'a@b']) expect(usernameProblem(name)).toBeDefined();
  });

  it('roughly check email addresses', () => {
    for (const email of ['a@b', 'volo@example.com', 'first.last+tag@sub.example.co.uk']) {
      expect(emailProblem(email)).toBeUndefined();
    }
    for (const email of ['', 'volo', '@example.com', 'volo@', 'a@b@c', 'vo lo@example.com', `${'x'.repeat(250)}@b.cd`]) {
      expect(emailProblem(email)).toBeDefined();
    }
  });
});

describe('tokens', () => {
  it('are 43 URL-safe characters, different every time', () => {
    const tokens = new Set(Array.from({ length: 50 }, generateToken));
    expect(tokens.size).toBe(50);
    for (const token of tokens) expect(isToken(token)).toBe(true);
    expect(isToken('too short')).toBe(false);
    expect(isToken(`${generateToken()}x`)).toBe(false);
  });

  it('hash to the same SHA-256 digest every time', () => {
    const token = generateToken();
    expect(hashToken(token)).toHaveLength(32);
    expect(hashToken(token).equals(hashToken(token))).toBe(true);
    expect(hashToken(generateToken()).equals(hashToken(token))).toBe(false);
  });
});
