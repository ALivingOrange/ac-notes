import { useMemo, useRef, type MouseEvent, type ReactNode } from 'react';
import type { LinkRef } from '../../db/schema';
import { useLinkHover } from '../../hooks/useLinkHover';
import { useNoteImages } from '../../hooks/useNoteImages';
import { renderBody } from '../../lib/markdown';
import type { NamedMap, NamedNote } from '../../lib/wikilinks';
import { HoverCard } from '../common/HoverCard';

interface MarkdownViewProps {
  /** Body in storage format. */
  body: string;
  /** The note's campaign: only its images are shown. */
  campaignId: string;
  notesById: ReadonlyMap<string, NamedNote>;
  mapsById: ReadonlyMap<string, NamedMap>;
  /** Called when a broken `[[Name]]` link is clicked. */
  onBrokenLinkClick: (name: string) => void;
  /** Content of the card shown while hovering a link to this note or map; null for none. */
  previewFor?: (target: LinkRef) => ReactNode;
}

/** Rendered note body. Working wikilinks are plain `#/note/<id>` or `#/map/<id>` links that show a preview on hover. */
export function MarkdownView({
  body,
  campaignId,
  notesById,
  mapsById,
  onBrokenLinkClick,
  previewFor,
}: MarkdownViewProps) {
  const html = useMemo(() => renderBody(body, notesById, mapsById), [body, notesById, mapsById]);
  const containerRef = useRef<HTMLDivElement>(null);
  useNoteImages(containerRef, html, campaignId);
  const { hovered, handlers } = useLinkHover();
  const preview = hovered && previewFor ? previewFor(hovered) : null;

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
      <div
        ref={containerRef}
        className="markdown"
        onClick={handleClick}
        {...handlers}
        dangerouslySetInnerHTML={{ __html: html }}
      />
      {hovered && preview && <HoverCard anchor={hovered.rect}>{preview}</HoverCard>}
    </>
  );
}
