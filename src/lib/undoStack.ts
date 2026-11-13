// A short in-memory undo stack, newest last, shared by pin undo and note-delete undo.

/** How many changes are kept; older ones can no longer be undone. */
export const UNDO_LIMIT = 5;

/** The stack with `entry` on top, dropping the oldest entries past `limit`. */
export function pushUndo<T>(stack: readonly T[], entry: T, limit = UNDO_LIMIT): T[] {
  return [...stack, entry].slice(-limit);
}

/** The newest entry (undefined when empty) and the stack without it. */
export function popUndo<T>(stack: readonly T[]): { entry: T | undefined; rest: T[] } {
  return { entry: stack.at(-1), rest: stack.slice(0, -1) };
}
