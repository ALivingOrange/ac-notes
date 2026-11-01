// Dragging a note or map out of the sidebar onto a map drops a pin to it.
// The dragged link travels in the drag data under its own type, so other
// drags (files, text, links from other pages) are never mistaken for one.

import { isLinkRef, type LinkRef } from '../db/schema';

export const LINK_DRAG_TYPE = 'application/x-ac-link';
/** Also set when the link is a map: unlike the data, types can be read during dragover. */
const MAP_LINK_DRAG_TYPE = 'application/x-ac-link-map';

/** The part of DataTransfer these functions use (so tests can pass a plain object). */
type DragData = Pick<DataTransfer, 'types' | 'getData' | 'setData'>;

export function setLinkDragData(data: DragData, target: LinkRef): void {
  data.setData(LINK_DRAG_TYPE, JSON.stringify({ kind: target.kind, id: target.id }));
  if (target.kind === 'map') data.setData(MAP_LINK_DRAG_TYPE, '1');
}

/** Whether a drag carries a link. Works during dragover, when the data itself can't be read yet. */
export function hasLinkDragData(data: Pick<DataTransfer, 'types'>): boolean {
  return Array.from(data.types).includes(LINK_DRAG_TYPE);
}

/** The kind of link a drag carries, or undefined if none. Works during dragover too. */
export function linkDragKind(data: Pick<DataTransfer, 'types'>): LinkRef['kind'] | undefined {
  if (!hasLinkDragData(data)) return undefined;
  return Array.from(data.types).includes(MAP_LINK_DRAG_TYPE) ? 'map' : 'note';
}

/** The dragged link, or undefined if the drag carries none (or something unreadable). */
export function readLinkDragData(data: DragData): LinkRef | undefined {
  const raw = data.getData(LINK_DRAG_TYPE);
  if (!raw) return undefined;
  try {
    const value: unknown = JSON.parse(raw);
    return isLinkRef(value) ? { kind: value.kind, id: value.id } : undefined;
  } catch {
    return undefined;
  }
}
