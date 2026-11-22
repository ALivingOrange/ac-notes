import { TEMPLATE_PLURALS, type Note } from '../../db/schema';
import { noteHref, TAGS_HREF, tagHref } from '../../lib/routes';
import { buildTagIndex, tagName, tagPage, type TagGroup } from '../../lib/tags';
import { useMemo } from 'react';

interface TagPageProps {
  /** The campaign's notes. */
  notes: Note[];
  path: string;
}

/** A tag's page: its full path as a title (ancestors are links), links down, then its notes, one heading per template (two sections when it has child tags). */
export function TagPage({ notes, path }: TagPageProps) {
  const index = useMemo(() => buildTagIndex(notes), [notes]);
  const page = useMemo(() => tagPage(index, notes, path), [index, notes, path]);

  return (
    <div className="page-message tag-page">
      <h1 className="tag-title">
        {page.ancestors.map((ancestor) => (
          <span key={ancestor}>
            <a href={tagHref(ancestor)}>{tagName(ancestor)}</a>/
          </span>
        ))}
        {page.name}
      </h1>
      <p className="tag-all">
        (<a href={TAGS_HREF}>All tags</a>)
      </p>
      {page.children.length > 0 && (
        <nav className="tag-links" aria-label="Subtags">
          <ul>
            {page.children.map((child) => (
              <li key={child.path}>
                <a href={tagHref(child.path)}>{tagName(child.path)}</a>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {page.direct.length === 0 && page.withSubtags.length === 0 && <p>No notes have this tag.</p>}
      <TagSections groups={page.direct} name={page.name} />
      <TagSections groups={page.withSubtags} name={page.name} suffix=" and subtags" />
    </div>
  );
}

/** One heading per template, each with its notes, in two columns when there is room; `tags` after a note's link show the exact tags it uses. */
function TagSections({ groups, name, suffix = '' }: { groups: TagGroup[]; name: string; suffix?: string }) {
  return (
    <div className="tag-sections">
      {groups.map((group) => (
        <section key={group.template}>
          <h2 className="tag-group-heading">
            {TEMPLATE_PLURALS[group.template]} in {name}
            {suffix}
          </h2>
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
    </div>
  );
}
