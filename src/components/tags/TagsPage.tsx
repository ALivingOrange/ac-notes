import { useMemo } from 'react';
import type { Note } from '../../db/schema';
import { plural } from '../../lib/format';
import { tagHref } from '../../lib/routes';
import { buildTagIndex, childTags, notesInTag, tagKey, tagName } from '../../lib/tags';

/** The top-level tags, each with how many notes it holds. */
export function TagsPage({ notes }: { notes: Note[] }) {
  const index = useMemo(() => buildTagIndex(notes), [notes]);
  const top = childTags(index, undefined);

  return (
    <div className="page-message tag-page">
      <h1>Tags</h1>
      {top.length === 0 && <p>No notes have tags yet.</p>}
      <ul>
        {top.map((tag) => (
          <li key={tag.path}>
            <a href={tagHref(tag.path)}>{tagName(tag.path)}</a>{' '}
            <span className="count">{plural(notesInTag(index, notes, tagKey(tag.path)).length, 'note')}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
