import type { LinkRef } from '../db/schema';
import { useCallback, useEffect, useRef, useState, type FocusEvent, type MouseEvent } from 'react';

export interface HoveredLink extends LinkRef {
  /** Where the link is on screen, for placing the preview next to it. */
  rect: DOMRect;
  /** The link's element. */
  element: HTMLElement;
}

/**
 * Tracks which note or map link (an element with `data-note-id` or
 * `data-map-id`) the mouse or keyboard focus rests on. A link only counts after a short pause, so moving
 * the mouse across text doesn't flash previews. Scrolling or Escape hides it.
 * Spread `handlers` on the element that contains the links.
 */
export function useLinkHover(delayMs = 350) {
  const [hovered, setHovered] = useState<HoveredLink | null>(null);
  const timerRef = useRef<number | undefined>(undefined);
  const currentLinkRef = useRef<HTMLElement | null>(null);

  const clear = useCallback(() => {
    window.clearTimeout(timerRef.current);
    currentLinkRef.current = null;
    setHovered(null);
  }, []);

  function enter(target: EventTarget | null) {
    const link = target instanceof Element ? target.closest<HTMLElement>('[data-note-id], [data-map-id]') : null;
    if (link === currentLinkRef.current) return;
    clear();
    const ref: LinkRef | undefined = link?.dataset.noteId
      ? { kind: 'note', id: link.dataset.noteId }
      : link?.dataset.mapId
        ? { kind: 'map', id: link.dataset.mapId }
        : undefined;
    if (!link || !ref) return;
    currentLinkRef.current = link;
    timerRef.current = window.setTimeout(
      () => setHovered({ ...ref, rect: link.getBoundingClientRect(), element: link }),
      delayMs,
    );
  }

  function leave(next: EventTarget | null) {
    // Moving onto a child of the same link isn't leaving it.
    if (next instanceof Node && currentLinkRef.current?.contains(next)) return;
    clear();
  }

  useEffect(() => {
    if (!hovered) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault(); // so the same press doesn't also close the note
      clear();
    };
    // Capture, so scrolling any container (not just the window) hides the preview.
    window.addEventListener('scroll', clear, true);
    // Capture again, so this runs before the close shortcut's listener.
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('scroll', clear, true);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [hovered, clear]);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  return {
    hovered,
    handlers: {
      onMouseOver: (event: MouseEvent) => enter(event.target),
      onMouseOut: (event: MouseEvent) => leave(event.relatedTarget),
      onFocus: (event: FocusEvent) => enter(event.target),
      onBlur: (event: FocusEvent) => leave(event.relatedTarget),
    },
  };
}
