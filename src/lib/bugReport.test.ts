import { describe, expect, it } from 'vitest';
import { buildReport, mailtoUrl, redactSecrets, type BugReportInput } from './bugReport';
import type { LoggedError } from './errorLog';

const KEY = '7KQ2-M9XD-A1B2-C3D4-E5F6-G7H8-J9K0-MNPQ';
const TOKEN = 'ab12'.repeat(16);
const NOTE_ID = '3f2b8c1e-9a4d-4e6f-8b7a-1c2d3e4f5a6b';

function loggedError(overrides: Partial<LoggedError> = {}): LoggedError {
  return { source: 'crash', name: 'TypeError', message: 'boom', page: 'note', count: 1, ...overrides };
}

const INPUT: BugReportInput = {
  description: 'The map went blank.',
  errors: [],
  buildId: 'abc1234',
  userAgent: 'TestBrowser/1.0',
  time: new Date('2026-11-04T12:00:00.000Z'),
};

describe('redactSecrets', () => {
  it('removes recovery codes however they are written', () => {
    for (const key of [KEY, KEY.replaceAll('-', ''), KEY.replaceAll('-', ' '), KEY.toLowerCase()]) {
      expect(redactSecrets(`the code is ${key}.`)).toBe('the code is [removed code].');
    }
  });

  it('removes the tokens in emailed links, even when what follows is not a valid token', () => {
    const link = 'kQ2m9XdA1b2C3d4E5f6G7h8J9k0MnPqRsTuVwXyZ_-0';
    expect(redactSecrets(`at https://example.test/#/reset-password/${link} now`)).toBe(
      'at https://example.test/#/reset-password/[removed] now',
    );
    expect(redactSecrets(`#/verify-email/${link}`)).toBe('#/verify-email/[removed]');
    expect(redactSecrets('#/reset-password/not-a-token')).toBe('#/reset-password/[removed]');
  });

  it('removes session tokens, wherever they are', () => {
    for (const token of [
      'kQ2m9XdA1b2C3d4E5f6G7h8J9k0MnPqRsTuVwXyZ_-0',
      '-Q2m9XdA1b2C3d4E5f6G7h8J9k0MnPqRsTuVwXyZ_-_',
    ]) {
      expect(redactSecrets(`Bearer ${token}.`)).toBe('Bearer [removed token].');
    }
  });

  it('removes login tokens and ids', () => {
    expect(redactSecrets(`Bearer ${TOKEN}`)).toBe('Bearer [removed token]');
    expect(redactSecrets(`Note not found: ${NOTE_ID}`)).toBe('Note not found: [id]');
  });

  it('leaves ordinary text and stack traces alone', () => {
    const text =
      'TypeError: x is not a function\n    at Xe (https://ac-notes.vercel.app/assets/index-AbCd1234.js:12:345)';
    expect(redactSecrets(text)).toBe(text);
  });
});

describe('buildReport', () => {
  it('holds the description, build, browser, and time', () => {
    const report = buildReport(INPUT);
    expect(report).toContain('The map went blank.');
    expect(report).toContain('abc1234');
    expect(report).toContain('TestBrowser/1.0');
    expect(report).toContain('2026-11-04T12:00:00.000Z');
    expect(report).toContain('No recent errors.');
  });

  it('lists the newest error first, with its page and count', () => {
    const report = buildReport({
      ...INPUT,
      errors: [
        loggedError({ message: 'older' }),
        loggedError({ message: 'newer', count: 3, page: 'map', stack: 'at f (a.js:1:1)' }),
      ],
    });
    expect(report.indexOf('newer')).toBeLessThan(report.indexOf('older'));
    expect(report).toContain('TypeError: newer (3 times)');
    expect(report).toContain('on the map page');
    expect(report).toContain('at f (a.js:1:1)');
  });

  it('scrubs secrets from the description and the errors', () => {
    const report = buildReport({
      ...INPUT,
      description: `I pasted ${KEY}`,
      errors: [loggedError({ message: `failed for ${TOKEN}`, stack: `at #/reset-password/${KEY}\nNote ${NOTE_ID}` })],
    });
    for (const secret of [KEY, TOKEN, NOTE_ID]) expect(report).not.toContain(secret);
  });

  it('says so when the description is empty', () => {
    expect(buildReport({ ...INPUT, description: '   ' })).toContain('(not filled in)');
  });
});

describe('mailtoUrl', () => {
  function bodyOf(url: string): string {
    return decodeURIComponent(url.slice(url.indexOf('&body=') + '&body='.length));
  }

  it('addresses the email, keeping the @ and encoding a plus tag', () => {
    expect(mailtoUrl('ac.notes+bugs@example.test', 'hi')).toMatch(
      /^mailto:ac\.notes%2Bbugs@example\.test\?subject=AC%20Notes%20bug%20report&body=hi$/,
    );
  });

  it('keeps short text whole, with email line breaks', () => {
    expect(bodyOf(mailtoUrl('a@example.test', 'one\ntwo'))).toBe('one\r\ntwo');
  });

  it('cuts long text from the end and says so', () => {
    const url = mailtoUrl('a@example.test', `The description.\n${'x'.repeat(5000)}`);
    expect(url.length).toBeLessThanOrEqual(1800);
    expect(bodyOf(url)).toMatch(/^The description\./);
    expect(bodyOf(url)).toContain('Copy report has all of it');
  });

  it('never cuts a character in half', () => {
    // Emoji at every possible offset, so one of them lands on the cut.
    for (let padding = 0; padding < 12; padding++) {
      const url = mailtoUrl('a@example.test', 'x'.repeat(padding) + '🐉'.repeat(1000));
      expect(url.length).toBeLessThanOrEqual(1800);
      expect(() => bodyOf(url)).not.toThrow();
    }
  });

  it('survives half of a surrogate pair in the text', () => {
    expect(bodyOf(mailtoUrl('a@example.test', 'bad \uD83D text'))).toBe('bad � text');
    expect(() => mailtoUrl('a@example.test', '\uD83D'.repeat(3000))).not.toThrow();
  });
});
