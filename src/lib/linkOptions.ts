// The notes and maps a user can pick from a list: the `[[` autocomplete in a
// note's body, link-typed fields, and what a pin points at. All three search
// the same options (see search.ts) and describe them the same way.

import {
  TEMPLATE_LABELS,
  TEMPLATE_PLURALS,
  type CampaignMap,
  type LinkRef,
  type Note,
  type TemplateType,
} from '../db/schema';
import { hasExactName, searchByName, type Searchable, type SearchResult } from './search';

/** A note or map in a pick list. */
export interface LinkOption extends Searchable {
  /** "<kind>:<record id>", so notes and maps can share one list. */
  id: string;
  ref: LinkRef;
  /** Shown next to the title, e.g. the template name or "Map". */
  detail: string;
  /** The note's template (notes only). */
  template?: TemplateType;
}

export function noteOption(note: Note): LinkOption {
  const ref: LinkRef = { kind: 'note', id: note.id };
  return {
    id: `note:${note.id}`,
    ref,
    title: note.title,
    aliases: note.aliases,
    detail: TEMPLATE_LABELS[note.template],
    template: note.template,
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

/**
 * What a link field's picker suggests for `query`. With `templates`, only
 * notes of those templates are searched, except that a note of another
 * template whose title or alias is exactly the query comes first, so a
 * deliberate pick still works.
 */
export function searchFieldOptions(
  options: readonly LinkOption[],
  query: string,
  templates: readonly TemplateType[] | undefined,
  limit: number,
): SearchResult<LinkOption>[] {
  if (!templates) return searchByName(options, query, limit);
  const fits = (option: LinkOption) => option.template !== undefined && templates.includes(option.template);
  const exactMisfits = searchByName(
    options.filter((option) => query.trim() !== '' && !fits(option) && hasExactName([option], query)),
    query,
    limit,
  );
  return [...exactMisfits, ...searchByName(options.filter(fits), query, limit)].slice(0, limit);
}

/** How a link field's search box describes what it searches, e.g. "Search characters and factions…". */
export function fieldSearchPlaceholder(templates: readonly TemplateType[] | undefined): string {
  if (!templates) return 'Search notes…';
  const names = templates.map((template) => TEMPLATE_PLURALS[template].toLowerCase());
  return `Search ${names.join(' and ')}…`;
}
