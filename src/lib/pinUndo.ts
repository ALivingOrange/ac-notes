// Undo for moving and deleting pins on a map. The map page keeps a short
// stack in memory, newest last; leaving the map forgets it.

import type { Pin } from '../db/schema';

/** One change that can be undone: a pin moved from `from` (percentages), or a pin deleted (as it was stored). */
export type PinUndo = { kind: 'move'; pinId: string; from: { x: number; y: number } } | { kind: 'delete'; pin: Pin };

/** How many changes are kept; older ones can no longer be undone. */
export const PIN_UNDO_LIMIT = 5;

/** The stack with `entry` on top, dropping the oldest entries past `limit`. */
export function pushUndo<T>(stack: readonly T[], entry: T, limit = PIN_UNDO_LIMIT): T[] {
  return [...stack, entry].slice(-limit);
}

/** The newest entry (undefined when empty) and the stack without it. */
export function popUndo<T>(stack: readonly T[]): { entry: T | undefined; rest: T[] } {
  return { entry: stack.at(-1), rest: stack.slice(0, -1) };
}

/** What the toast says after the change. */
export function pinUndoMessage(entry: PinUndo): string {
  return entry.kind === 'move' ? 'Pin moved' : 'Pin deleted';
}
