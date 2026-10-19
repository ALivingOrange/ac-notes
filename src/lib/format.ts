// Small text helpers for the UI.

/** plural(1, 'note') → "1 note", plural(3, 'note') → "3 notes" */
export function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

/** "2026-10-13T18:04:00.000Z" → "Oct 13, 2026, 11:04 AM" (in the user's locale) */
export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'an unknown date';
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}
