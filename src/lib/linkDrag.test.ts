import { describe, expect, it } from 'vitest';
import { hasLinkDragData, LINK_DRAG_TYPE, linkDragKind, readLinkDragData, setLinkDragData } from './linkDrag';

/** A stand-in for the browser's DataTransfer. */
function fakeDragData(initial: Record<string, string> = {}) {
  const store = new Map(Object.entries(initial));
  return {
    get types() {
      return [...store.keys()];
    },
    getData: (type: string) => store.get(type) ?? '',
    setData: (type: string, value: string) => void store.set(type, value),
  };
}

describe('link drag data', () => {
  it('reads back the link that was set', () => {
    const data = fakeDragData();
    setLinkDragData(data, { kind: 'map', id: 'abc' });
    expect(hasLinkDragData(data)).toBe(true);
    expect(readLinkDragData(data)).toEqual({ kind: 'map', id: 'abc' });
  });

  it('tells map links from note links before the drop', () => {
    const mapDrag = fakeDragData();
    setLinkDragData(mapDrag, { kind: 'map', id: 'abc' });
    const noteDrag = fakeDragData();
    setLinkDragData(noteDrag, { kind: 'note', id: 'def' });
    expect(linkDragKind(mapDrag)).toBe('map');
    expect(linkDragKind(noteDrag)).toBe('note');
    expect(linkDragKind(fakeDragData({ 'text/plain': 'hello' }))).toBeUndefined();
  });

  it('ignores drags that carry no link', () => {
    const data = fakeDragData({ 'text/plain': 'hello' });
    expect(hasLinkDragData(data)).toBe(false);
    expect(readLinkDragData(data)).toBeUndefined();
  });

  it('ignores unreadable link data', () => {
    expect(readLinkDragData(fakeDragData({ [LINK_DRAG_TYPE]: 'not json' }))).toBeUndefined();
    expect(readLinkDragData(fakeDragData({ [LINK_DRAG_TYPE]: '{"kind":"pin","id":"x"}' }))).toBeUndefined();
  });
});
