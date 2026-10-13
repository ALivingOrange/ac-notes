import { useMemo, type CSSProperties, type MouseEvent, type ReactNode } from 'react';
import { useLinkHover } from '../hooks/useLinkHover';
import { renderBody } from '../lib/markdown';
import type { NamedNote } from '../lib/wikilinks';

interface MarkdownViewProps {
  /** Body in storage format. */
  body: string;
  notesById: ReadonlyMap<string, NamedNote>;
  /** Called when a broken `[[Name]]` link is clicked. */
  onBrokenLinkClick: (name: string) => void;
  /** Content of the card shown while hovering a link to this note; null for none. */
  previewFor?: (noteId: string) => ReactNode;
}

// Keep in sync with .hover-card in index.css.
const CARD_WIDTH_PX = 352;
const CARD_MAX_HEIGHT_PX = 288;
const GAP_PX = 6;
const EDGE_PX = 8;

/** Below the link if it fits, otherwise above it; never past the window's sides. */
function cardPosition(link: DOMRect): CSSProperties {
  const left = Math.max(EDGE_PX, Math.min(link.left, window.innerWidth - CARD_WIDTH_PX - EDGE_PX));
  const fitsBelow = link.bottom + GAP_PX + CARD_MAX_HEIGHT_PX <= window.innerHeight - EDGE_PX;
  return fitsBelow ? { left, top: link.bottom + GAP_PX } : { left, bottom: window.innerHeight - link.top + GAP_PX };
}

/** Rendered note body. Working wikilinks are plain `#/note/<id>` links that show a preview on hover. */
export function MarkdownView({ body, notesById, onBrokenLinkClick, previewFor }: MarkdownViewProps) {
  const html = useMemo(() => renderBody(body, notesById), [body, notesById]);
  const { hovered, handlers } = useLinkHover();
  const preview = hovered && previewFor ? previewFor(hovered.noteId) : null;

  function handleClick(event: MouseEvent<HTMLDivElement>) {
    if (!(event.target instanceof Element)) return;
    const brokenLink = event.target.closest<HTMLElement>('[data-stub-title]');
    const name = brokenLink?.dataset.stubTitle;
    if (name) onBrokenLinkClick(name);
  }

  if (body.trim() === '') {
    return <p className="markdown-empty">Nothing written yet.</p>;
  }
  return (
    <>
      {/* `renderBody` escapes everything the user wrote, so this HTML is safe. */}
      <div className="markdown" onClick={handleClick} {...handlers} dangerouslySetInnerHTML={{ __html: html }} />
      {hovered && preview && (
        <div className="hover-card" role="tooltip" style={cardPosition(hovered.rect)}>
          {preview}
        </div>
      )}
    </>
  );
}
