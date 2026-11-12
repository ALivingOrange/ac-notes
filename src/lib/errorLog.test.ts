import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearErrors, recentErrors, recordError, subscribeToErrors } from './errorLog';

describe('errorLog', () => {
  beforeEach(clearErrors);

  it('keeps only the newest errors', () => {
    for (let i = 1; i <= 7; i++) recordError(new Error(`error ${i}`), 'test');
    expect(recentErrors().map((error) => error.message)).toEqual([
      'error 3',
      'error 4',
      'error 5',
      'error 6',
      'error 7',
    ]);
  });

  it('counts a repeat and makes it the newest, instead of adding it again', () => {
    recordError(new Error('first'), 'test');
    recordError(new Error('second'), 'test');
    recordError(new Error('first'), 'test');
    expect(recentErrors().map((error) => [error.message, error.count])).toEqual([
      ['second', 1],
      ['first', 2],
    ]);
  });

  it('accepts thrown values that are not Errors', () => {
    recordError('just text', 'test');
    recordError(undefined, 'test');
    expect(recentErrors().map((error) => error.message)).toEqual(['just text', 'undefined']);
    expect(recentErrors()[0]?.stack).toBeUndefined();
  });

  it('caps long messages and stacks', () => {
    const error = new Error('m'.repeat(5000));
    error.stack = 's'.repeat(5000);
    recordError(error, 'test');
    expect(recentErrors()[0]?.message).toHaveLength(500);
    expect(recentErrors()[0]?.stack).toHaveLength(1500);
  });

  it('notes the kind of page, never its link', () => {
    vi.stubGlobal('location', { hash: '#/reset-password/kQ2m9XdA1b2C3d4E5f6G7h8J9k0MnPqRsTuVwXyZ_-0' });
    recordError(new Error('boom'), 'test');
    vi.unstubAllGlobals();
    expect(recentErrors()[0]?.page).toBe('resetPassword');
    expect(JSON.stringify(recentErrors())).not.toContain('kQ2m9');
  });

  it('gives React a new list only when something changed, and tells listeners', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToErrors(listener);
    const before = recentErrors();
    expect(recentErrors()).toBe(before);
    recordError(new Error('boom'), 'test');
    expect(listener).toHaveBeenCalledOnce();
    expect(recentErrors()).not.toBe(before);
    unsubscribe();
    recordError(new Error('again'), 'test');
    expect(listener).toHaveBeenCalledOnce();
  });
});
