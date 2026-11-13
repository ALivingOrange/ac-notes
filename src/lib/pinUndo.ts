// Undo for moving and deleting pins on a map. The map page keeps a short
// stack in memory (`undoStack.ts`); leaving the map forgets it.

import type { Pin } from '../db/schema';

/** One change that can be undone: a pin moved from `from` (percentages), or a pin deleted (as it was stored). */
export type PinUndo = { kind: 'move'; pinId: string; from: { x: number; y: number } } | { kind: 'delete'; pin: Pin };

/** What the toast says after the change. */
export function pinUndoMessage(entry: PinUndo): string {
  return entry.kind === 'move' ? 'Pin moved' : 'Pin deleted';
}
