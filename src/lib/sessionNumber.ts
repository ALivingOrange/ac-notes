// Session numbers: each session note stores its number in `fields.sessionNumber`,
// so renaming a session keeps it. Older notes fall back to a title like "Session 3".

import { SESSION_NUMBER_FIELD_KEY, type Note } from '../db/schema';
import { compareByTitle } from './compare';

/** The session's number: its stored field (digits only), else a "Session <n>" title, else undefined. Undefined for other templates. */
export function sessionNumberOf(note: Note): number | undefined {
  if (note.template !== 'session') return undefined;
  const stored = note.fields[SESSION_NUMBER_FIELD_KEY];
  if (typeof stored === 'string' && /^\d+$/.test(stored.trim())) return Number(stored.trim());
  const match = /^session\s+(\d+)$/i.exec(note.title.trim());
  return match ? Number(match[1]) : undefined;
}

/**
 * The number a new session gets: one past the highest session number, or the
 * count of sessions if none has a number (so the first is 0). `excludeId` skips
 * the note being changed.
 */
export function nextSessionNumber(notes: readonly Note[], excludeId?: string): number {
  const sessions = notes.filter((note) => note.template === 'session' && note.id !== excludeId);
  const numbers = sessions.flatMap((note) => sessionNumberOf(note) ?? []);
  return numbers.length > 0 ? Math.max(...numbers) + 1 : sessions.length;
}

/** True if `n` appears in the title as a standalone number ("Session 04" and "4th Session" show 4; "Session 14" does not). */
export function titleShowsNumber(title: string, n: number): boolean {
  return new RegExp(`(?<!\\d)0*${n}(?!\\d)`).test(title);
}

/** "(n)" for a numbered session whose title doesn't show its number, else undefined. */
export function sessionNumberSuffix(note: Note): string | undefined {
  const n = sessionNumberOf(note);
  return n !== undefined && !titleShowsNumber(note.title, n) ? `(${n})` : undefined;
}

/** Orders session notes by number (lowest first), then those without one by title. Any other notes compare by title. */
export function compareSessions(a: Note, b: Note): number {
  const na = sessionNumberOf(a);
  const nb = sessionNumberOf(b);
  if (na !== undefined && nb !== undefined && na !== nb) return na - nb;
  if (na !== undefined && nb === undefined) return -1;
  if (na === undefined && nb !== undefined) return 1;
  return compareByTitle(a, b);
}
