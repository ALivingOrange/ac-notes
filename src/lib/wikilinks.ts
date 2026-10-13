// Wikilinks: parsing, name resolution, and conversion between the two body formats.
//
// Storage format (what is saved in Note.body):
//   [[id:<uuid>]]          link to a note; it shows the note's current title
//   [[id:<uuid>|display]]  link to a note with custom display text
//   [[Title]]              a link that has not been resolved to a note yet ("broken")
//
// Editor format (what the user sees and types):
//   [[Title]] and [[Title|display]], matched against titles and aliases (case-insensitive).
//   [[id:...]] is accepted too. The editor shows it when a title can't be written safely.
//
// The display part is only stored when the user writes one, so renaming a note
// changes the text of every plain link to it (invariant 1).

import type { Note } from '../db/schema';

export type BodySegment =
  | { type: 'text'; text: string }
  | { type: 'idLink'; id: string; display?: string }
  | { type: 'titleLink'; title: string; display?: string };

export type WikilinkSegment = Exclude<BodySegment, { type: 'text' }>;

/** `[[target]]` or `[[target|display]]`, all on one line. */
const WIKILINK_SOURCE = String.raw`\[\[([^\[\]|\n]+)(?:\|([^\[\]\n]+))?\]\]`;
const ID_PREFIX = 'id:';

function toLinkSegment(target: string, display: string | undefined): WikilinkSegment {
  if (target.startsWith(ID_PREFIX) && target.length > ID_PREFIX.length) {
    const id = target.slice(ID_PREFIX.length);
    return display === undefined ? { type: 'idLink', id } : { type: 'idLink', id, display };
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
  const target = link.type === 'idLink' ? ID_PREFIX + link.id : link.title;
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

/** Ids of the notes a stored body links to, in order of first appearance. */
export function linkedNoteIds(storedBody: string): string[] {
  const ids = new Set<string>();
  for (const segment of parseBody(storedBody)) {
    if (segment.type === 'idLink') ids.add(segment.id);
  }
  return [...ids];
}

// ---------------------------------------------------------------------------
// Resolving names (titles and aliases) to notes
// ---------------------------------------------------------------------------

export type NamedNote = Pick<Note, 'id' | 'title' | 'aliases' | 'createdAt'>;

export interface NameMatch {
  id: string;
  matchedBy: 'title' | 'alias';
}

/** Lower-cased, trimmed name used as a lookup key. */
export type NameIndex = Map<string, NameMatch>;

export function normalizeName(name: string): string {
  return name.trim().toLowerCase();
}

function byCreation(a: NamedNote, b: NamedNote): number {
  return a.createdAt - b.createdAt || a.id.localeCompare(b.id);
}

/**
 * Builds the lookup used to resolve `[[Name]]`. When several notes share a
 * name, the result is still deterministic: a title beats an alias, and among
 * equals the note created first wins.
 */
export function buildNameIndex(notes: readonly NamedNote[]): NameIndex {
  const index: NameIndex = new Map();
  const ordered = [...notes].sort(byCreation);

  for (const note of ordered) {
    const key = normalizeName(note.title);
    if (key !== '' && !index.has(key)) index.set(key, { id: note.id, matchedBy: 'title' });
  }
  for (const note of ordered) {
    for (const alias of note.aliases) {
      const key = normalizeName(alias);
      if (key !== '' && !index.has(key)) index.set(key, { id: note.id, matchedBy: 'alias' });
    }
  }
  return index;
}

export function resolveName(index: NameIndex, name: string): NameMatch | undefined {
  return index.get(normalizeName(name));
}

/**
 * Whether `[[title]]` can stand for this note in the editor: the title has to
 * survive parsing and resolve back to the same note.
 */
export function canLinkByTitle(index: NameIndex, noteId: string, title: string): boolean {
  if (/[\[\]|\n]/.test(title) || title.startsWith(ID_PREFIX)) return false;
  return resolveName(index, title)?.id === noteId;
}

// ---------------------------------------------------------------------------
// Converting between storage and editor formats
// ---------------------------------------------------------------------------

/**
 * Editor text → stored body. Title links that match a note become id links.
 * Ones that don't match anything stay as title links and render as broken.
 */
export function toStorage(editorText: string, index: NameIndex): string {
  const segments = parseBody(editorText).map((segment): BodySegment => {
    if (segment.type !== 'titleLink') return segment;
    const match = resolveName(index, segment.title);
    if (!match) return segment;
    // Linking through an alias keeps the alias as the visible text.
    const display = segment.display ?? (match.matchedBy === 'alias' ? segment.title : undefined);
    return display === undefined ? { type: 'idLink', id: match.id } : { type: 'idLink', id: match.id, display };
  });
  return serializeBody(segments);
}

/**
 * Stored body → editor text. Id links show the current title of their note.
 * Links to deleted notes, or to titles that can't round-trip, stay as id links.
 */
export function toEditor(storedBody: string, notesById: ReadonlyMap<string, NamedNote>, index: NameIndex): string {
  const segments = parseBody(storedBody).map((segment): BodySegment => {
    if (segment.type !== 'idLink') return segment;
    const note = notesById.get(segment.id);
    if (!note || !canLinkByTitle(index, note.id, note.title)) return segment;
    return segment.display === undefined
      ? { type: 'titleLink', title: note.title }
      : { type: 'titleLink', title: note.title, display: segment.display };
  });
  return serializeBody(segments);
}

/**
 * Text to insert when the user picks a note in the `[[` autocomplete. Uses the
 * title when it resolves back to that note, otherwise the id form, so the link
 * always points at the note that was picked. `display` is dropped if it
 * contains characters the link syntax can't hold.
 */
export function wikilinkFor(note: NamedNote, index: NameIndex, display?: string): string {
  const target = canLinkByTitle(index, note.id, note.title)
    ? { type: 'titleLink' as const, title: note.title }
    : { type: 'idLink' as const, id: note.id };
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
