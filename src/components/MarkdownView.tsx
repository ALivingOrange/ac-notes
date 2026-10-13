import { useMemo, type MouseEvent, type ReactNode } from 'react';
import { useLinkHover } from '../hooks/useLinkHover';
import { renderBody } from '../lib/markdown';
import type { NamedNote } from '../lib/wikilinks';
import { HoverCard } from './HoverCard';

interface MarkdownViewProps {
  /** Body in storage format. */
  body: string;
  notesById: ReadonlyMap<string, NamedNote>;
  /** Called when a broken `[[Name]]` link is clicked. */
  onBrokenLinkClick: (name: string) => void;
  /** Content of the card shown while hovering a link to this note; null for none. */
  previewFor?: (noteId: string) => ReactNode;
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
      {hovered && preview && <HoverCard anchor={hovered.rect}>{preview}</HoverCard>}
    </>
  );
}
