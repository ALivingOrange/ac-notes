import { describe, expect, it } from 'vitest';
import { pinUndoMessage, popUndo, pushUndo, PIN_UNDO_LIMIT, type PinUndo } from './pinUndo';

const move = (pinId: string): PinUndo => ({ kind: 'move', pinId, from: { x: 10, y: 20 } });

describe('pin undo stack', () => {
  it('undoes the newest change first', () => {
    let stack = pushUndo([], move('a'));
    stack = pushUndo(stack, move('b'));
    const first = popUndo(stack);
    expect(first.entry).toEqual(move('b'));
    const second = popUndo(first.rest);
    expect(second.entry).toEqual(move('a'));
    expect(second.rest).toEqual([]);
  });

  it('is empty-safe', () => {
    expect(popUndo([])).toEqual({ entry: undefined, rest: [] });
  });

  it('keeps only the newest few changes', () => {
    let stack: PinUndo[] = [];
    for (let index = 0; index < PIN_UNDO_LIMIT + 3; index++) stack = pushUndo(stack, move(`pin${index}`));
    expect(stack).toHaveLength(PIN_UNDO_LIMIT);
    expect(stack[0]).toEqual(move('pin3'));
    expect(stack.at(-1)).toEqual(move(`pin${PIN_UNDO_LIMIT + 2}`));
  });

  it('does not change the stack it was given', () => {
    const stack = [move('a')];
    pushUndo(stack, move('b'));
    popUndo(stack);
    expect(stack).toEqual([move('a')]);
  });

  it('names the change', () => {
    expect(pinUndoMessage(move('a'))).toBe('Pin moved');
    const pin = { id: 'a', mapId: 'm', x: 1, y: 2, target: { kind: 'note', id: 'n' } } as const;
    expect(pinUndoMessage({ kind: 'delete', pin })).toBe('Pin deleted');
  });
});
