// Small text helpers for the UI.

import type { LinkKind } from '../db/schema';

/** What a link to a deleted note or map shows, on its own (a pin, a field, a heading). */
export const DELETED_LABEL: Record<LinkKind, string> = { note: 'Deleted note', map: 'Deleted map' };

/** The same, in the middle of a sentence (a note body, a summary). */
export const DELETED_TEXT: Record<LinkKind, string> = { note: 'deleted note', map: 'deleted map' };

/** plural(1, 'note') → "1 note", plural(3, 'note') → "3 notes" */
export function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

/**
 * The part of a delete confirmation about links that will break: `count` other
 * notes or maps link to what is being deleted. Empty if none do.
 */
export function brokenLinksWarning(count: number): string {
  if (count === 0) return '';
  const who = count === 1 ? 'note or map links' : 'notes or maps link';
  return `\n\n${count} other ${who} here. Those links will show as broken.`;
}

/** "2026-10-13T18:04:00.000Z" → "Oct 13, 2026, 11:04 AM" (in the user's locale) */
export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'an unknown date';
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
