import { describe, expect, it } from 'vitest';
import { popUndo, pushUndo, UNDO_LIMIT } from './undoStack';

interface Entry {
  kind: 'move';
  pinId: string;
  from: { x: number; y: number };
}

const move = (pinId: string): Entry => ({ kind: 'move', pinId, from: { x: 10, y: 20 } });

describe('undo stack', () => {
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
    let stack: Entry[] = [];
    for (let index = 0; index < UNDO_LIMIT + 3; index++) stack = pushUndo(stack, move(`pin${index}`));
    expect(stack).toHaveLength(UNDO_LIMIT);
    expect(stack[0]).toEqual(move('pin3'));
    expect(stack.at(-1)).toEqual(move(`pin${UNDO_LIMIT + 2}`));
  });

  it('does not change the stack it was given', () => {
    const stack = [move('a')];
    pushUndo(stack, move('b'));
    popUndo(stack);
    expect(stack).toEqual([move('a')]);
  });
});
