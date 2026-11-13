import { TEMPLATE_PLURALS, type Note } from '../../db/schema';
import { noteHref, TAGS_HREF, tagHref } from '../../lib/routes';
import { buildTagIndex, tagName, tagPage } from '../../lib/tags';
import { useMemo } from 'react';

interface TagPageProps {
  /** The campaign's notes. */
  notes: Note[];
  path: string;
}

/** A tag's page: a link up, links down, then every entry under it, one heading per template. */
export function TagPage({ notes, path }: TagPageProps) {
  const index = useMemo(() => buildTagIndex(notes), [notes]);
  const page = useMemo(() => tagPage(index, notes, path), [index, notes, path]);

  return (
    <div className="page-message tag-page">
      <nav className="tag-links" aria-label="Related tags">
        {page.parent !== undefined ? (
          <a href={tagHref(page.parent)}>{tagName(page.parent)}</a>
        ) : (
          <a href={TAGS_HREF}>All tags</a>
        )}
        {page.children.length > 0 && (
          <ul>
            {page.children.map((child) => (
              <li key={child.path}>
                <a href={tagHref(child.path)}>{tagName(child.path)}</a>
              </li>
            ))}
          </ul>
        )}
      </nav>
      {page.groups.length === 0 && <p>No notes have this tag.</p>}
      {page.groups.map((group) => (
        <section key={group.template}>
          <h1>
            {TEMPLATE_PLURALS[group.template]} in {page.name}
          </h1>
          <ul>
            {group.notes.map((note) => (
              <li key={note.id}>
                <a href={noteHref(note.id)}>{note.title || 'Untitled'}</a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
