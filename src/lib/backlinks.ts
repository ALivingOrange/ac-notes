// Turns LinkIndex rows that point at a record into the groups the backlinks
// panel shows: one group per kind of link, each sorted by title.

import {
  isLinkRef,
  TEMPLATES,
  type CampaignMap,
  type LinkIndexEntry,
  type LinkKind,
  type LinkRef,
  type LinkVia,
  type Note,
} from '../db/schema';

export interface BacklinkSource {
  kind: LinkKind;
  id: string;
  title: string;
  /** For field links: which fields of the source point here, e.g. "Location". */
  detail?: string;
}

export interface BacklinkGroup {
  via: LinkVia;
  sources: BacklinkSource[];
}

/** The order groups are shown in. */
export const VIA_ORDER: readonly LinkVia[] = ['wikilink', 'field', 'pin'];

/** Labels of the source note's current fields that link to the target. */
function linkingFieldLabels(source: Note, target: LinkRef): string {
  return TEMPLATES[source.template]
    .filter((field) => {
      const value = source.fields[field.key];
      return isLinkRef(value) && value.kind === target.kind && value.id === target.id;
    })
    .map((field) => field.label)
    .join(', ');
}

function compareSources(a: BacklinkSource, b: BacklinkSource): number {
  return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id);
}

/**
 * Groups backlinks by how they link (wikilink, field, pin). Links from the
 * target to itself are left out. So are rows whose source no longer exists;
 * deleting a record removes its rows, so these only appear for a moment while
 * the live queries catch up. Empty groups are omitted.
 */
export function groupBacklinks(
  target: LinkRef,
  entries: readonly LinkIndexEntry[],
  notesById: ReadonlyMap<string, Note>,
  mapsById: ReadonlyMap<string, CampaignMap>,
): BacklinkGroup[] {
  const groups = new Map<LinkVia, BacklinkSource[]>(VIA_ORDER.map((via) => [via, []]));

  for (const entry of entries) {
    if (entry.sourceKind === target.kind && entry.sourceId === target.id) continue;

    let source: BacklinkSource | undefined;
    if (entry.sourceKind === 'note') {
      const note = notesById.get(entry.sourceId);
      if (note) {
        source = { kind: 'note', id: note.id, title: note.title || 'Untitled' };
        if (entry.via === 'field') source.detail = linkingFieldLabels(note, target);
      }
    } else {
      const map = mapsById.get(entry.sourceId);
      if (map) source = { kind: 'map', id: map.id, title: map.title || 'Untitled' };
    }
    if (source) groups.get(entry.via)?.push(source);
  }

  return VIA_ORDER.map((via) => ({ via, sources: (groups.get(via) ?? []).sort(compareSources) })).filter(
    (group) => group.sources.length > 0,
  );
}
