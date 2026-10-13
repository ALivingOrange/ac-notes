// Wikilinks: parsing, name resolution, and conversion between the two body formats.
//
// Storage format (what is saved in Note.body):
//   [[id:<uuid>]]          link to a note; it shows the note's current title
//   [[id:<uuid>|display]]  link to a note with custom display text
//   [[map:<uuid>]]         link to a map (same two forms as note links)
//   [[Title]]              a link that has not been resolved yet ("broken")
//
// Editor format (what the user sees and types):
//   [[Title]] and [[Title|display]], matched against note titles, map titles,
//   and note aliases (case-insensitive). [[id:...]] and [[map:...]] are accepted
//   too. The editor shows them when a title can't be written safely.
//
// The display part is only stored when the user writes one, so renaming a note
// changes the text of every plain link to it (invariant 1).

import type { CampaignMap, LinkKind, LinkRef, Note } from '../db/schema';

export type BodySegment =
  | { type: 'text'; text: string }
  | { type: 'idLink'; kind: LinkKind; id: string; display?: string }
  | { type: 'titleLink'; title: string; display?: string };

export type WikilinkSegment = Exclude<BodySegment, { type: 'text' }>;

/** `[[target]]` or `[[target|display]]`, all on one line. */
const WIKILINK_SOURCE = String.raw`\[\[([^\[\]|\n]+)(?:\|([^\[\]\n]+))?\]\]`;

/** What comes before the id in `[[...]]`, per kind of record. */
const ID_PREFIXES: Record<LinkKind, string> = { note: 'id:', map: 'map:' };
const LINK_KINDS = Object.keys(ID_PREFIXES) as LinkKind[];

function toLinkSegment(target: string, display: string | undefined): WikilinkSegment {
  for (const kind of LINK_KINDS) {
    const prefix = ID_PREFIXES[kind];
    if (target.startsWith(prefix) && target.length > prefix.length) {
      const id = target.slice(prefix.length);
      return display === undefined ? { type: 'idLink', kind, id } : { type: 'idLink', kind, id, display };
    }
  }
  return display === undefined ? { type: 'titleLink', title: target } : { type: 'titleLink', title: target, display };
}

/** Splits text into plain text and wikilinks. `serializeBody` reverses it exactly. */
export function parseBody(text: string): BodySegment[] {
  const segments: BodySegment[] = [];
  const pattern = new RegExp(WIKILINK_SOURCE, 'g');
  let textStart = 0;

  for (const match of text.matchAll(pattern)) {
    if (match.index > textStart) {
      segments.push({ type: 'text', text: text.slice(textStart, match.index) });
    }
    segments.push(toLinkSegment(match[1] ?? '', match[2]));
    textStart = match.index + match[0].length;
  }
  if (textStart < text.length) {
    segments.push({ type: 'text', text: text.slice(textStart) });
  }
  return segments;
}

export function serializeLink(link: WikilinkSegment): string {
  const target = link.type === 'idLink' ? ID_PREFIXES[link.kind] + link.id : link.title;
  return link.display === undefined ? `[[${target}]]` : `[[${target}|${link.display}]]`;
}

export function serializeBody(segments: BodySegment[]): string {
  return segments.map((segment) => (segment.type === 'text' ? segment.text : serializeLink(segment))).join('');
}

/**
 * Matches a wikilink that starts exactly at `position`. Used by the markdown
 * renderer, so rendering and parsing share one grammar.
 */
export function matchWikilinkAt(text: string, position: number): { link: WikilinkSegment; length: number } | null {
  const pattern = new RegExp(WIKILINK_SOURCE, 'y');
  pattern.lastIndex = position;
  const match = pattern.exec(text);
  if (!match) return null;
  return { link: toLinkSegment(match[1] ?? '', match[2]), length: match[0].length };
}

/** The notes and maps a stored body links to, in order of first appearance. */
export function linkedRefs(storedBody: string): LinkRef[] {
  const refs = new Map<string, LinkRef>();
  for (const segment of parseBody(storedBody)) {
    if (segment.type !== 'idLink') continue;
    const key = `${segment.kind}:${segment.id}`;
    if (!refs.has(key)) refs.set(key, { kind: segment.kind, id: segment.id });
  }
  return [...refs.values()];
}

// ---------------------------------------------------------------------------
// Resolving names (titles and aliases) to notes
// ---------------------------------------------------------------------------

export type NamedNote = Pick<Note, 'id' | 'title' | 'aliases' | 'createdAt'>;
/** Maps have a title but no aliases. */
export type NamedMap = Pick<CampaignMap, 'id' | 'title' | 'createdAt'>;

export interface NameMatch {
  kind: LinkKind;
  id: string;
  matchedBy: 'title' | 'alias';
}

/** Lower-cased, trimmed name used as a lookup key. */
export type NameIndex = Map<string, NameMatch>;

export function normalizeName(name: string): string {
  return name.trim().toLowerCase();
}

function byCreation(a: { id: string; createdAt: number }, b: { id: string; createdAt: number }): number {
  return a.createdAt - b.createdAt || a.id.localeCompare(b.id);
}

/**
 * Builds the lookup used to resolve `[[Name]]`. When several records share a
 * name, the result is still deterministic: note titles beat map titles, map
 * titles beat aliases, and among equals the one created first wins.
 */
export function buildNameIndex(notes: readonly NamedNote[], maps: readonly NamedMap[] = []): NameIndex {
  const index: NameIndex = new Map();
  const orderedNotes = [...notes].sort(byCreation);
  const orderedMaps = [...maps].sort(byCreation);

  function add(name: string, match: NameMatch) {
    const key = normalizeName(name);
    if (key !== '' && !index.has(key)) index.set(key, match);
  }

  for (const note of orderedNotes) add(note.title, { kind: 'note', id: note.id, matchedBy: 'title' });
  for (const map of orderedMaps) add(map.title, { kind: 'map', id: map.id, matchedBy: 'title' });
  for (const note of orderedNotes) {
    for (const alias of note.aliases) add(alias, { kind: 'note', id: note.id, matchedBy: 'alias' });
  }
  return index;
}

export function resolveName(index: NameIndex, name: string): NameMatch | undefined {
  return index.get(normalizeName(name));
}

/**
 * Whether `[[title]]` can stand for this record in the editor: the title has to
 * survive parsing and resolve back to the same record.
 */
export function canLinkByTitle(index: NameIndex, ref: LinkRef, title: string): boolean {
  if (/[\[\]|\n]/.test(title) || LINK_KINDS.some((kind) => title.startsWith(ID_PREFIXES[kind]))) return false;
  const match = resolveName(index, title);
  return match?.kind === ref.kind && match.id === ref.id;
}

/** A note or map the user can link to, as offered by the `[[` autocomplete. */
export interface LinkCandidate extends LinkRef {
  title: string;
  aliases: readonly string[];
  /** Shown next to the title, e.g. the template name or "Map". */
  detail: string;
}

// ---------------------------------------------------------------------------
// Converting between storage and editor formats
// ---------------------------------------------------------------------------

/**
 * Editor text → stored body. Title links that match a note or map become id links.
 * Ones that don't match anything stay as title links and render as broken.
 */
export function toStorage(editorText: string, index: NameIndex): string {
  const segments = parseBody(editorText).map((segment): BodySegment => {
    if (segment.type !== 'titleLink') return segment;
    const match = resolveName(index, segment.title);
    if (!match) return segment;
    // Linking through an alias keeps the alias as the visible text.
    const display = segment.display ?? (match.matchedBy === 'alias' ? segment.title : undefined);
    const { kind, id } = match;
    return display === undefined ? { type: 'idLink', kind, id } : { type: 'idLink', kind, id, display };
  });
  return serializeBody(segments);
}

/**
 * Stored body → editor text. Id links show the current title of their note or
 * map. Links to deleted records, or to titles that can't round-trip, stay as
 * id links.
 */
export function toEditor(
  storedBody: string,
  notesById: ReadonlyMap<string, NamedNote>,
  index: NameIndex,
  mapsById: ReadonlyMap<string, NamedMap> = new Map(),
): string {
  const segments = parseBody(storedBody).map((segment): BodySegment => {
    if (segment.type !== 'idLink') return segment;
    const record = (segment.kind === 'note' ? notesById : mapsById).get(segment.id);
    if (!record || !canLinkByTitle(index, segment, record.title)) return segment;
    return segment.display === undefined
      ? { type: 'titleLink', title: record.title }
      : { type: 'titleLink', title: record.title, display: segment.display };
  });
  return serializeBody(segments);
}

/**
 * Text to insert when the user picks a note or map in the `[[` autocomplete.
 * Uses the title when it resolves back to that record, otherwise the id form,
 * so the link always points at what was picked. `display` is dropped if it
 * contains characters the link syntax can't hold.
 */
export function wikilinkFor(record: Pick<LinkCandidate, 'kind' | 'id' | 'title'>, index: NameIndex, display?: string): string {
  const target = canLinkByTitle(index, record, record.title)
    ? { type: 'titleLink' as const, title: record.title }
    : { type: 'idLink' as const, kind: record.kind, id: record.id };
  const safeDisplay = display !== undefined && display.trim() !== '' && !/[\[\]\n]/.test(display);
  return serializeLink(safeDisplay ? { ...target, display } : target);
}

/**
 * Finds an unfinished `[[query` that ends at the caret, on the caret's line.
 * Returns where the `[[` starts and what has been typed after it.
 */
export function findOpenWikilink(text: string, caret: number): { start: number; query: string } | null {
  const lineStart = text.lastIndexOf('\n', caret - 1) + 1;
  const beforeCaret = text.slice(lineStart, caret);
  const open = beforeCaret.lastIndexOf('[[');
  if (open === -1) return null;
  const query = beforeCaret.slice(open + 2);
  if (/[\[\]|]/.test(query)) return null;
  return { start: lineStart + open, query };
}
