import { useMemo, type MouseEvent } from 'react';
import { renderBody } from '../lib/markdown';
import type { NamedNote } from '../lib/wikilinks';

interface MarkdownViewProps {
  /** Body in storage format. */
  body: string;
  notesById: ReadonlyMap<string, NamedNote>;
  /** Called when a broken `[[Name]]` link is clicked. */
  onBrokenLinkClick: (name: string) => void;
}

/** Rendered note body. Working wikilinks are plain `#/note/<id>` links. */
export function MarkdownView({ body, notesById, onBrokenLinkClick }: MarkdownViewProps) {
  const html = useMemo(() => renderBody(body, notesById), [body, notesById]);

  function handleClick(event: MouseEvent<HTMLDivElement>) {
    if (!(event.target instanceof Element)) return;
    const brokenLink = event.target.closest<HTMLElement>('[data-stub-title]');
    const name = brokenLink?.dataset.stubTitle;
    if (name) onBrokenLinkClick(name);
  }

  if (body.trim() === '') {
    return <p className="markdown-empty">Nothing written yet.</p>;
  }
  // `renderBody` escapes everything the user wrote, so this HTML is safe.
  return <div className="markdown" onClick={handleClick} dangerouslySetInnerHTML={{ __html: html }} />;
}
