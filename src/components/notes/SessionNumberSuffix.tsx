import type { Note } from '../../db/schema';
import { sessionNumberSuffix } from '../../lib/sessionNumber';

/** A muted "(n)" after a session's title when the title doesn't show its number. Nothing for other notes. */
export function SessionNumberSuffix({ note }: { note: Note }) {
  const suffix = sessionNumberSuffix(note);
  return suffix === undefined ? null : <span className="session-number-suffix">{suffix}</span>;
}
