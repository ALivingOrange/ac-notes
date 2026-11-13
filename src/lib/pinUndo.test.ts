import { describe, expect, it } from 'vitest';
import { pinUndoMessage } from './pinUndo';

describe('pin undo', () => {
  it('names the change', () => {
    expect(pinUndoMessage({ kind: 'move', pinId: 'a', from: { x: 10, y: 20 } })).toBe('Pin moved');
    const pin = { id: 'a', mapId: 'm', x: 1, y: 2, target: { kind: 'note', id: 'n' } } as const;
    expect(pinUndoMessage({ kind: 'delete', pin })).toBe('Pin deleted');
  });
});
