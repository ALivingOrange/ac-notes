// Where the mouse was last seen, for when the page changed under it without
// it moving: the browser may not have updated `:hover` yet.

import type { Point } from './mapView';

let last: Point | undefined;

if (typeof window !== 'undefined') {
  window.addEventListener('pointermove', (event) => (last = { x: event.clientX, y: event.clientY }), { passive: true });
}

/** Whether the mouse is over `element` (or one of its children). */
export function isPointerOver(element: Element): boolean {
  if (element.matches(':hover')) return true;
  if (!last) return false;
  const under = document.elementFromPoint(last.x, last.y);
  return under !== null && element.contains(under);
}
