import { TEMPLATE_PLURALS, type Note } from '../../db/schema';
import { noteHref, TAGS_HREF, tagHref } from '../../lib/routes';
import { buildTagIndex, tagName, tagPage, type TagGroup } from '../../lib/tags';
import { useMemo } from 'react';

interface TagPageProps {
  /** The campaign's notes. */
  notes: Note[];
  path: string;
}

/** A tag's page: a link up, links down, then its notes, one heading per template (two sections when it has child tags). */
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
      {page.direct.length === 0 && page.withSubtags.length === 0 && <p>No notes have this tag.</p>}
      <TagSections groups={page.direct} name={page.name} />
      <TagSections groups={page.withSubtags} name={page.name} suffix=" and subtags" />
    </div>
  );
}

/** One heading per template, each with its notes; `tags` after a note's link show the exact tags it uses. */
function TagSections({ groups, name, suffix = '' }: { groups: TagGroup[]; name: string; suffix?: string }) {
  return (
    <>
      {groups.map((group) => (
        <section key={group.template}>
          <h1>
            {TEMPLATE_PLURALS[group.template]} in {name}
            {suffix}
          </h1>
          <ul>
            {group.entries.map(({ note, tags }) => (
              <li key={note.id}>
                <a href={noteHref(note.id)}>{note.title || 'Untitled'}</a>
                {tags.length > 0 && <span className="tag-used">({tags.join(', ')})</span>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
