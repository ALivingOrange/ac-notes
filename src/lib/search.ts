// Fuzzy search over titles and aliases (used by the `[[` autocomplete and the
// link-field picker), plus field values and body text (used by the command palette).
// Ranking is deterministic: same items and query → same order.

import { compareByTitle, compareNames } from './compare';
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
      .sort(compareByTitle)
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
    .sort((a, b) => b.score - a.score || aliasLast(a) - aliasLast(b) || compareByTitle(a.item, b.item))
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
// Body text: prepared once per note, matched by words, shown as a snippet
// ---------------------------------------------------------------------------

/**
 * Body text prepared for search: `text` is what the user sees, `folded` the
 * same text lower-cased character by character, so a position in one is the
 * same position in the other (snippets are cut from `text` that way).
 */
export interface SearchText {
  text: string;
  folded: string;
}

export const EMPTY_SEARCH_TEXT: SearchText = { text: '', folded: '' };

/**
 * Lower-cases each character on its own, keeping the few whose lower case is
 * longer (like "İ"), so the result has exactly the same length as the input.
 */
function foldCase(text: string): string {
  // Lower-casing never shortens a character, so the same length means none grew.
  const lower = text.toLowerCase();
  if (lower.length === text.length) return lower;
  let folded = '';
  for (const char of text) {
    const lower = char.toLowerCase();
    folded += lower.length === char.length ? lower : char;
  }
  return folded;
}

/**
 * Turns plain body text (wikilinks already replaced by what they show, see
 * `bodyToPlainText`) into searchable text: markdown markers and link URLs
 * dropped, and all whitespace, newlines included, run together into single spaces.
 */
export function toSearchText(plainBody: string): SearchText {
  const text = plainBody
    .split('\n')
    .map((line) => line.replace(/^\s*(#{1,6}\s+|>\s*|[-*+]\s+(\[[ xX]\]\s+)?|\d+[.)]\s+)/, ''))
    .join(' ')
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/[*_`~]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return { text, folded: foldCase(text) };
}

/** The query's words, folded like `toSearchText`. */
export function queryWords(query: string): string[] {
  return foldCase(query.trim())
    .split(/\s+/)
    .filter((word) => word !== '');
}

function isWordChar(char: string | undefined): boolean {
  return char !== undefined && /[\p{L}\p{N}]/u.test(char);
}

/** True if `word` appears in `folded` at the start of a word. */
function hasWordStart(folded: string, word: string): boolean {
  for (let at = folded.indexOf(word); at !== -1; at = folded.indexOf(word, at + 1)) {
    if (!isWordChar(folded[at - 1])) return true;
  }
  return false;
}

/**
 * Scores body text against the query's words; 0 means no match. Every word
 * must appear, as a substring (not as scattered letters, which would match
 * almost any long text). Score 1, plus 2 if the words appear together as one
 * phrase, plus 1 if each word appears at the start of a word.
 */
export function scoreBody(words: readonly string[], body: SearchText): number {
  if (words.length === 0 || !words.every((word) => body.folded.includes(word))) return 0;
  const phraseScore = words.length > 1 && body.folded.includes(words.join(' ')) ? 2 : 0;
  const wordStartScore = words.every((word) => hasWordStart(body.folded, word)) ? 1 : 0;
  return 1 + phraseScore + wordStartScore;
}

/** A short piece of body text, and the parts of it that matched the query. */
export interface Snippet {
  text: string;
  /** [start, end) ranges in `text`, in order, never overlapping or touching. */
  highlights: [number, number][];
}

/** Characters kept before the first match, and in the whole snippet (about). */
const SNIPPET_LEAD = 30;
const SNIPPET_LENGTH = 110;

/**
 * The part of the body around the first match (of the whole phrase if it
 * appears, else of the earliest word), cut at spaces, with "…" where text was
 * left out. Every occurrence of the phrase in it is highlighted, or, if the
 * words don't appear together, every occurrence of each word.
 */
export function bodySnippet(words: readonly string[], body: SearchText): Snippet {
  const phraseAt = body.folded.indexOf(words.join(' '));
  const wordStarts = words.map((word) => body.folded.indexOf(word)).filter((at) => at !== -1);
  const firstAt = phraseAt !== -1 ? phraseAt : Math.min(body.folded.length, ...wordStarts);

  let start = Math.max(0, firstAt - SNIPPET_LEAD);
  if (start > 0) {
    // Start after a space, unless that would cut into the match.
    const space = body.text.indexOf(' ', start);
    if (space !== -1 && space < firstAt) start = space + 1;
  }
  let end = Math.min(body.text.length, start + SNIPPET_LENGTH);
  if (end < body.text.length) {
    const space = body.text.lastIndexOf(' ', end);
    if (space > firstAt) end = space;
  }

  const prefix = start > 0 ? '…' : '';
  const suffix = end < body.text.length ? '…' : '';
  const shown = body.folded.slice(start, end);

  // Mark the phrase where it appears; marking each word too would light up every "the".
  const marked = phraseAt !== -1 ? [words.join(' ')] : words;
  const ranges: [number, number][] = [];
  for (const word of marked) {
    for (let at = shown.indexOf(word); at !== -1; at = shown.indexOf(word, at + 1)) {
      ranges.push([prefix.length + at, prefix.length + at + word.length]);
    }
  }
  ranges.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const highlights: [number, number][] = [];
  for (const [rangeStart, rangeEnd] of ranges) {
    const last = highlights[highlights.length - 1];
    if (last && rangeStart <= last[1]) last[1] = Math.max(last[1], rangeEnd);
    else highlights.push([rangeStart, rangeEnd]);
  }

  return { text: prefix + body.text.slice(start, end) + suffix, highlights };
}

// ---------------------------------------------------------------------------
// Command palette search: names first, then field values, then body text
// ---------------------------------------------------------------------------

export interface PaletteSearchable extends Searchable {
  kind: 'note' | 'map';
  /** Field values as text, in template order. Empty for maps. */
  fields: readonly FieldText[];
  /** From `toSearchText`, built once per note rather than per keystroke. `EMPTY_SEARCH_TEXT` for maps. */
  body: SearchText;
}

export interface PaletteSearchResult<T extends PaletteSearchable> {
  item: T;
  /** The title, alias, or field value that matched best (the title for a body match). */
  matchedName: string;
  matchedBy: 'title' | 'alias' | 'field' | 'body';
  /** Label of the matching field, when matchedBy is 'field'. */
  matchedField?: string;
  /** The text around the match, when matchedBy is 'body'. */
  snippet?: Snippet;
  score: number;
}

/** Field values only match on a word start or substring; scattered letters would match too much. */
const MIN_FIELD_SCORE = 400;

/** The item's best-matching field value. The earlier field wins a tie. */
function bestFieldMatch<T extends PaletteSearchable>(query: string, item: T): PaletteSearchResult<T> | undefined {
  let best: PaletteSearchResult<T> | undefined;
  for (const field of item.fields) {
    const score = scoreName(query, normalizeName(field.text));
    if (score >= MIN_FIELD_SCORE && score > (best?.score ?? 0)) {
      best = { item, matchedName: field.text, matchedBy: 'field', matchedField: field.label, score };
    }
  }
  return best;
}

/** By title, then a note before a map with the same title (as `[[Name]]` resolves), then by id. */
function compareItems(a: PaletteSearchable, b: PaletteSearchable): number {
  const kindOrder = (item: PaletteSearchable) => (item.kind === 'note' ? 0 : 1);
  return compareNames(a.title, b.title) || kindOrder(a) - kindOrder(b) || a.id.localeCompare(b.id);
}

/**
 * Searches note and map titles, note aliases, field values, and body text.
 * Each item appears once, in the best group it matches: every title or alias
 * match ranks above every field match, and every field match above every body
 * match, so typing a note's exact name always puts it first. Name matches are
 * ordered like `searchByName`; the other groups by score, then title. An empty
 * query returns nothing.
 */
export function searchPalette<T extends PaletteSearchable>(
  items: readonly T[],
  query: string,
  limit = 20,
): PaletteSearchResult<T>[] {
  const normalizedQuery = normalizeName(query);
  if (normalizedQuery === '') return [];
  const words = queryWords(query);

  const nameResults: PaletteSearchResult<T>[] = [];
  const fieldResults: PaletteSearchResult<T>[] = [];
  const bodyResults: PaletteSearchResult<T>[] = [];
  for (const item of items) {
    const nameMatch = bestMatch(normalizedQuery, item);
    if (nameMatch) {
      nameResults.push(nameMatch);
      continue;
    }
    const fieldMatch = bestFieldMatch(normalizedQuery, item);
    if (fieldMatch) {
      fieldResults.push(fieldMatch);
      continue;
    }
    const bodyScore = scoreBody(words, item.body);
    if (bodyScore > 0) bodyResults.push({ item, matchedName: item.title, matchedBy: 'body', score: bodyScore });
  }

  const aliasLast = (result: PaletteSearchResult<T>) => (result.matchedBy === 'alias' ? 1 : 0);
  nameResults.sort((a, b) => b.score - a.score || aliasLast(a) - aliasLast(b) || compareItems(a.item, b.item));
  fieldResults.sort((a, b) => b.score - a.score || compareItems(a.item, b.item));
  bodyResults.sort((a, b) => b.score - a.score || compareItems(a.item, b.item));

  // Snippets are cut only for the results that are shown.
  return [...nameResults, ...fieldResults, ...bodyResults]
    .slice(0, limit)
    .map((result) =>
      result.matchedBy === 'body' ? { ...result, snippet: bodySnippet(words, result.item.body) } : result,
    );
}
