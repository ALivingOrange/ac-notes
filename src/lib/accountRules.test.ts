import { describe, expect, it } from 'vitest';
import { passwordProblem } from './accountRules';

describe('passwordProblem', () => {
  it('accepts a long enough password that isn’t the username', () => {
    expect(passwordProblem('a few good words', 'volo')).toBeUndefined();
    expect(passwordProblem('12345678')).toBeUndefined();
  });

  it('explains what is wrong', () => {
    expect(passwordProblem('short')).toBe('Use at least 8 characters for your password.');
    expect(passwordProblem('x'.repeat(201))).toBe('Use at most 200 characters for your password.');
    expect(passwordProblem('VOLOTHAMP', 'volothamp')).toBe('Your password can’t be your username.');
  });
});
