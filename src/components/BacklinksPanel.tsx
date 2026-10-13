import { useLiveQuery } from 'dexie-react-hooks';
import { getBacklinks } from '../db/linkIndex';
import type { CampaignMap, LinkRef, LinkVia, Note } from '../db/schema';
import { groupBacklinks } from '../lib/backlinks';
import { noteHref } from '../lib/routes';

const GROUP_HEADINGS: Record<LinkVia, string> = {
  wikilink: 'Mentioned in',
  field: 'Linked from fields',
  pin: 'Pinned on maps',
};

interface BacklinksPanelProps {
  target: LinkRef;
  notesById: ReadonlyMap<string, Note>;
  mapsById: ReadonlyMap<string, CampaignMap>;
}

/** Everything that links to `target`, grouped by how it links. Updates live. */
export function BacklinksPanel({ target, notesById, mapsById }: BacklinksPanelProps) {
  const entries = useLiveQuery(() => getBacklinks(target.kind, target.id), [target.kind, target.id]);
  if (!entries) return null;

  const groups = groupBacklinks(target, entries, notesById, mapsById);
  const total = groups.reduce((sum, group) => sum + group.sources.length, 0);

  return (
    <section className="backlinks" aria-labelledby="backlinks-heading">
      <h2 id="backlinks-heading">
        Backlinks <span className="count">{total}</span>
      </h2>
      {groups.length === 0 ? (
        <p className="muted">Nothing links here yet.</p>
      ) : (
        groups.map((group) => (
          <div key={group.via} className="backlink-group">
            <h3>{GROUP_HEADINGS[group.via]}</h3>
            <ul>
              {group.sources.map((source) => (
                <li key={`${source.kind}:${source.id}`}>
                  {source.kind === 'note' ? (
                    <a href={noteHref(source.id)}>{source.title}</a>
                  ) : (
                    // Maps get their own page in Phase 3.
                    <span>{source.title}</span>
                  )}
                  {source.kind === 'map' && <span className="template-tag">Map</span>}
                  {source.detail && <span className="backlink-detail">{source.detail}</span>}
                </li>
              ))}
            </ul>
          </div>
        ))
      )}
    </section>
  );
}
