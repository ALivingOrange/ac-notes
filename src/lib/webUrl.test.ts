import { describe, expect, it } from 'vitest';
import { isWebUrl } from './webUrl';

describe('isWebUrl', () => {
  it.each(['https://example.com/', 'http://example.com/a?b=c#d', 'HTTPS://EXAMPLE.COM', '  https://example.com'])(
    'accepts %j',
    (url) => {
      expect(isWebUrl(url)).toBe(true);
    },
  );

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    '  javascript:alert(1)',
    'java\nscript:alert(1)',
    'java\tscript:alert(1)',
    '\u0001javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'blob:https://example.com/00000000-0000-4000-8000-000000000000',
    'file:///etc/passwd',
    'ms-msdt:/id',
    'mailto:someone@example.com',
    'example.com',
    '/relative',
    '//example.com',
    '',
  ])('refuses %j', (url) => {
    expect(isWebUrl(url)).toBe(false);
  });
});
