import { useCallback, useEffect, useRef, useState, type FocusEvent, type MouseEvent } from 'react';

export interface HoveredLink {
  noteId: string;
  /** Where the link is on screen, for placing the preview next to it. */
  rect: DOMRect;
}

/**
 * Tracks which note link (an element with `data-note-id`) the mouse or
 * keyboard focus rests on. A link only counts after a short pause, so moving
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
    const link = target instanceof Element ? target.closest<HTMLElement>('[data-note-id]') : null;
    if (link === currentLinkRef.current) return;
    clear();
    const noteId = link?.dataset.noteId;
    if (!link || !noteId) return;
    currentLinkRef.current = link;
    timerRef.current = window.setTimeout(() => setHovered({ noteId, rect: link.getBoundingClientRect() }), delayMs);
  }

  function leave(next: EventTarget | null) {
    // Moving onto a child of the same link isn't leaving it.
    if (next instanceof Node && currentLinkRef.current?.contains(next)) return;
    clear();
  }

  useEffect(() => {
    if (!hovered) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') clear();
    };
    // Capture, so scrolling any container (not just the window) hides the preview.
    window.addEventListener('scroll', clear, true);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('scroll', clear, true);
      window.removeEventListener('keydown', handleKeyDown);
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
