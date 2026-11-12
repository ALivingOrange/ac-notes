// The notes and maps a user can pick from a list: the `[[` autocomplete in a
// note's body, link-typed fields, and what a pin points at. All three search
// the same options (see search.ts) and describe them the same way.

import { TEMPLATE_LABELS, type CampaignMap, type LinkRef, type Note } from '../db/schema';
import type { Searchable, SearchResult } from './search';

/** A note or map in a pick list. */
export interface LinkOption extends Searchable {
  /** "<kind>:<record id>", so notes and maps can share one list. */
  id: string;
  ref: LinkRef;
  /** Shown next to the title, e.g. the template name or "Map". */
  detail: string;
}

export function noteOption(note: Note): LinkOption {
  const ref: LinkRef = { kind: 'note', id: note.id };
  return {
    id: `note:${note.id}`,
    ref,
    title: note.title,
    aliases: note.aliases,
    detail: TEMPLATE_LABELS[note.template],
  };
}

export function mapOption(map: CampaignMap): LinkOption {
  const ref: LinkRef = { kind: 'map', id: map.id };
  return { id: `map:${map.id}`, ref, title: map.title, aliases: [], detail: 'Map' };
}

/** What a suggestion shows under its title: the option's detail, and the alias that matched, if it was one. */
export function suggestionDetail(result: SearchResult<LinkOption>): string {
  const { item } = result;
  return result.matchedBy === 'alias' ? `${item.detail} · alias “${result.matchedName}”` : item.detail;
}
