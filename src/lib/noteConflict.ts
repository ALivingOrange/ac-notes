// Two windows can have the same note open. This decides what the one that
// didn't make a change should do when the saved note turns out to be newer.

import type { Note } from '../db/schema';

export type ExternalChange = 'none' | 'reload' | 'conflict';

/**
 * `knownUpdatedAt` is the `updatedAt` this window last loaded or saved. A newer
 * saved note came from somewhere else. With nothing unsaved here it is simply
 * loaded (`reload`); with unsaved edits the user has to choose (`conflict`).
 */
export function externalChange(
  knownUpdatedAt: number,
  note: Pick<Note, 'updatedAt'>,
  hasUnsavedEdits: boolean,
): ExternalChange {
  if (note.updatedAt <= knownUpdatedAt) return 'none';
  return hasUnsavedEdits ? 'conflict' : 'reload';
}
