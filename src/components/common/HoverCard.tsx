import type { CSSProperties, ReactNode } from 'react';

// Keep in sync with .hover-card in styles/hover-previews.css.
const CARD_WIDTH_PX = 352;
const CARD_MAX_HEIGHT_PX = 288;
const GAP_PX = 6;
const EDGE_PX = 8;

/** Below the anchor if it fits, otherwise above it; never past the window's sides. */
function cardPosition(anchor: DOMRect): CSSProperties {
  const left = Math.max(EDGE_PX, Math.min(anchor.left, window.innerWidth - CARD_WIDTH_PX - EDGE_PX));
  const fitsBelow = anchor.bottom + GAP_PX + CARD_MAX_HEIGHT_PX <= window.innerHeight - EDGE_PX;
  return fitsBelow ? { left, top: anchor.bottom + GAP_PX } : { left, bottom: window.innerHeight - anchor.top + GAP_PX };
}

/** A floating, non-interactive card next to `anchor` (a link's or pin's screen position). */
export function HoverCard({ anchor, children }: { anchor: DOMRect; children: ReactNode }) {
  return (
    <div className="hover-card" role="tooltip" style={cardPosition(anchor)}>
      {children}
    </div>
  );
}
