// Bug reports: plain text the user reads first and then sends themselves, by
// email or by pasting it. The app sends nothing on its own.

import type { LoggedError } from './errorLog';

/** The address reports go to, set when the app is built. Unset: reports can only be copied. */
export function bugReportAddress(): string | undefined {
  return import.meta.env.VITE_BUG_REPORT_EMAIL?.trim() || undefined;
}

/** Which build of the app this is: a short commit id on Vercel (see vite.config.ts), else "dev". */
export function appBuildId(): string {
  return import.meta.env.VITE_BUILD_ID ?? 'dev';
}

/**
 * Removes what must never leave the browser by accident, from text that may
 * quote it (an error message, or something pasted into the description). Text
 * the user wrote in notes isn't in here: errors name notes by id at most.
 */
export function redactSecrets(text: string): string {
  return (
    text
      .replace(/#\/(verify-email|reset-password)\/\S*/g, '#/$1/[removed]')
      .replace(/\b[0-9a-f]{64}\b/gi, '[removed token]')
      // Session tokens and the tokens in emailed links. Base64url, so they can start or end with - or _.
      .replace(/(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g, '[removed token]')
      .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '[id]')
      .replace(/\b[0-9a-z]{4}(?:[- ]?[0-9a-z]{4}){7}\b/gi, '[removed code]')
  );
}

export interface BugReportInput {
  description: string;
  /** Oldest first, as recentErrors() gives them. */
  errors: readonly LoggedError[];
  buildId: string;
  userAgent: string;
  time: Date;
}

function errorSection(error: LoggedError): string {
  const times = error.count > 1 ? ` (${error.count} times)` : '';
  const heading = `${error.name}: ${error.message}${times}`;
  const place = `Caught by: ${error.source}, on the ${error.page} page`;
  return [heading, place, error.stack].filter((line) => line !== undefined).join('\n');
}

/**
 * The report's text. The most useful parts come first, since an email link
 * may have to cut off the end: the description, then the newest error.
 */
export function buildReport({ description, errors, buildId, userAgent, time }: BugReportInput): string {
  const sections = [
    `What happened:\n${description.trim() || '(not filled in)'}`,
    `App build: ${buildId}\nBrowser: ${userAgent}\nTime: ${time.toISOString()}`,
    errors.length > 0
      ? `Recent errors, newest first:\n\n${errors.toReversed().map(errorSection).join('\n\n')}`
      : 'No recent errors.',
  ];
  return redactSecrets(sections.join('\n\n'));
}

/** Some browsers and mail programs drop longer links. */
const MAX_MAILTO_LENGTH = 1800;
const SUBJECT = 'AC Notes bug report';
const CUT_NOTE = '\n\n[Cut short to fit in an email link. Copy report has all of it.]';

/** encodeURIComponent throws on half of a surrogate pair, which hostile or cut text can hold. */
function encode(text: string): string {
  return encodeURIComponent(text.replace(/\p{Cs}/gu, '�').replace(/\r?\n/g, '\r\n'));
}

/** A link that opens a new email holding `text`, cut off at the end if it wouldn't fit. */
export function mailtoUrl(address: string, text: string): string {
  const recipient = address.split('@').map(encodeURIComponent).join('@');
  const start = `mailto:${recipient}?subject=${encode(SUBJECT)}&body=`;
  const whole = start + encode(text);
  if (whole.length <= MAX_MAILTO_LENGTH) return whole;

  const room = MAX_MAILTO_LENGTH - start.length - encode(CUT_NOTE).length;
  let body = '';
  // By whole characters (code points), measuring each one encoded, so nothing is cut in half.
  for (const character of text) {
    const encoded = encode(character);
    if (body.length + encoded.length > room) break;
    body += encoded;
  }
  return start + body + encode(CUT_NOTE);
}
