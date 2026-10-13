// Fuzzy search over titles and aliases (used by the `[[` autocomplete and the
// link-field picker), plus field values (used by the command palette).
// Ranking is deterministic: same items and query → same order.

import type { FieldText } from './noteSummary';
import { normalizeName } from './wikilinks';

export interface Searchable {
  id: string;
  title: string;
  aliases: readonly string[];
}

export interface SearchResult<T extends Searchable> {
  item: T;
  /** The title or alias that matched best. */
  matchedName: string;
  matchedBy: 'title' | 'alias';
  score: number;
}

/** True if every character of `query` appears in `name`, in order. */
function isSubsequence(query: string, name: string): boolean {
  let position = 0;
  for (const char of query) {
    position = name.indexOf(char, position);
    if (position === -1) return false;
    position += 1;
  }
  return true;
}

/**
 * Scores how well one name matches the query, higher is better, 0 means no
 * match. Both arguments must already be normalized.
 */
export function scoreName(query: string, name: string): number {
  if (query === '' || name === '') return 0;
  if (name === query) return 1000;
  if (name.startsWith(query)) return 800;
  if (name.split(/\s+/).some((word) => word.startsWith(query))) return 600;
  if (name.includes(query)) return 400;
  if (isSubsequence(query, name)) return 200;
  return 0;
}

function compareTitles(a: Searchable, b: Searchable): number {
  return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id);
}

/** The item's best-matching name. The title wins a tie with an alias. */
function bestMatch<T extends Searchable>(query: string, item: T): SearchResult<T> | undefined {
  let best: SearchResult<T> | undefined;
  const titleScore = scoreName(query, normalizeName(item.title));
  if (titleScore > 0) best = { item, matchedName: item.title, matchedBy: 'title', score: titleScore };

  for (const alias of item.aliases) {
    const score = scoreName(query, normalizeName(alias));
    if (score > (best?.score ?? 0)) best = { item, matchedName: alias, matchedBy: 'alias', score };
  }
  return best;
}

/**
 * Searches titles and aliases. Results are ordered by score, then title
 * matches before alias matches, then by title. An empty query returns every
 * item sorted by title.
 */
export function searchByName<T extends Searchable>(items: readonly T[], query: string, limit = 20): SearchResult<T>[] {
  const normalizedQuery = normalizeName(query);

  if (normalizedQuery === '') {
    return [...items]
      .sort(compareTitles)
      .slice(0, limit)
      .map((item) => ({ item, matchedName: item.title, matchedBy: 'title', score: 0 }));
  }

  const results: SearchResult<T>[] = [];
  for (const item of items) {
    const match = bestMatch(normalizedQuery, item);
    if (match) results.push(match);
  }

  const aliasLast = (result: SearchResult<T>) => (result.matchedBy === 'alias' ? 1 : 0);
  return results
    .sort((a, b) => b.score - a.score || aliasLast(a) - aliasLast(b) || compareTitles(a.item, b.item))
    .slice(0, limit);
}

/** True if some item's title or alias equals the query (ignoring case). */
export function hasExactName(items: readonly Searchable[], query: string): boolean {
  const normalizedQuery = normalizeName(query);
  return items.some(
    (item) =>
      normalizeName(item.title) === normalizedQuery ||
      item.aliases.some((alias) => normalizeName(alias) === normalizedQuery),
  );
}

// ---------------------------------------------------------------------------
// Command palette search: names first, then field values
// ---------------------------------------------------------------------------

export interface FieldSearchable extends Searchable {
  /** Field values as text, in template order. */
  fields: readonly FieldText[];
}

export interface FieldSearchResult<T extends FieldSearchable> {
  item: T;
  /** The title, alias, or field value that matched best. */
  matchedName: string;
  matchedBy: 'title' | 'alias' | 'field';
  /** Label of the matching field, when matchedBy is 'field'. */
  matchedField?: string;
  score: number;
}

/** Field values only match on a word start or substring; scattered letters would match too much. */
const MIN_FIELD_SCORE = 400;

/** The item's best-matching field value. The earlier field wins a tie. */
function bestFieldMatch<T extends FieldSearchable>(query: string, item: T): FieldSearchResult<T> | undefined {
  let best: FieldSearchResult<T> | undefined;
  for (const field of item.fields) {
    const score = scoreName(query, normalizeName(field.text));
    if (score >= MIN_FIELD_SCORE && score > (best?.score ?? 0)) {
      best = { item, matchedName: field.text, matchedBy: 'field', matchedField: field.label, score };
    }
  }
  return best;
}

/**
 * Searches titles, aliases, and field values. Every title or alias match ranks
 * above every field match, so typing a note's exact name always puts it first.
 * Within each group, results are ordered like `searchByName`. An empty query
 * returns nothing.
 */
export function searchWithFields<T extends FieldSearchable>(
  items: readonly T[],
  query: string,
  limit = 20,
): FieldSearchResult<T>[] {
  const normalizedQuery = normalizeName(query);
  if (normalizedQuery === '') return [];

  const nameResults: FieldSearchResult<T>[] = searchByName(items, query, Infinity);
  const matchedIds = new Set(nameResults.map((result) => result.item.id));

  const fieldResults: FieldSearchResult<T>[] = [];
  for (const item of items) {
    if (matchedIds.has(item.id)) continue;
    const match = bestFieldMatch(normalizedQuery, item);
    if (match) fieldResults.push(match);
  }
  fieldResults.sort((a, b) => b.score - a.score || compareTitles(a.item, b.item));

  return [...nameResults, ...fieldResults].slice(0, limit);
}
