// Tags: free-text labels on a note, nested with "/" ("weapons/slashing/longswords").
// A tag counts toward every ancestor. Everything here is pure and deterministic.

import { TAGS_FIELD_KEY, TEMPLATE_TYPES, type FieldValue, type Note, type TemplateType } from '../db/schema';
import { compareByTitle } from './compare';
import { compareSessions } from './sessionNumber';

/** Trim, drop a leading `#`, tidy every "/"-separated segment, drop empty ones. "" if nothing is left. */
export function normalizeTag(text: string): string {
  const withoutHash = text.trim().replace(/^#/, '');
  return withoutHash
    .split('/')
    .map((segment) => segment.trim().replace(/\s+/g, ' '))
    .filter((segment) => segment !== '')
    .join('/');
}

/** What tags match on: case does not matter. */
export function tagKey(path: string): string {
  return path.toLowerCase();
}

/** The last segment: "weapons/slashing/longswords" → "longswords". */
export function tagName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** The path without its last segment, or undefined for a top-level tag. */
export function parentTag(path: string): string | undefined {
  const cut = path.lastIndexOf('/');
  return cut === -1 ? undefined : path.slice(0, cut);
}

/**
 * The note's tags as stored (normalized, repeats dropped, in the order given).
 * Imported files may be hostile, so anything unreadable is no tags.
 */
export function noteTags(note: { fields: Record<string, FieldValue> }): string[] {
  const value = note.fields[TAGS_FIELD_KEY];
  if (typeof value !== 'string') return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return uniqueTags(parsed.filter((item): item is string => typeof item === 'string'));
}

function uniqueTags(texts: readonly string[]): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const text of texts) {
    const tag = normalizeTag(text);
    if (tag !== '' && !seen.has(tagKey(tag))) {
      seen.add(tagKey(tag));
      tags.push(tag);
    }
  }
  return tags;
}

/** `fields` with the tags set (normalized, repeats dropped); none removes the field. */
export function withTags(fields: Record<string, FieldValue>, tags: readonly string[]): Record<string, FieldValue> {
  const next = { ...fields };
  const clean = uniqueTags(tags);
  if (clean.length === 0) delete next[TAGS_FIELD_KEY];
  else next[TAGS_FIELD_KEY] = JSON.stringify(clean);
  return next;
}

export interface TagInfo {
  /** The tag as shown: the spelling on the oldest note that uses it. */
  path: string;
  /** Notes tagged with exactly this tag (not its descendants). */
  directNoteIds: string[];
}

/** Every tag in use and every ancestor of one, by key. */
export type TagIndex = Map<string, TagInfo>;

export function buildTagIndex(notes: readonly Note[]): TagIndex {
  const index: TagIndex = new Map();
  const oldestFirst = [...notes].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  for (const note of oldestFirst) {
    for (const tag of noteTags(note)) {
      const segments = tag.split('/');
      for (let length = 1; length <= segments.length; length += 1) {
        const path = segments.slice(0, length).join('/');
        const info = index.get(tagKey(path)) ?? { path, directNoteIds: [] };
        index.set(tagKey(path), info);
        if (length === segments.length) info.directNoteIds.push(note.id);
      }
    }
  }
  return index;
}

/** The tags directly below `key` (or the top-level ones, for undefined), sorted by name. */
export function childTags(index: TagIndex, key: string | undefined): TagInfo[] {
  const children = [...index.entries()]
    .filter(([childKey]) => (key === undefined ? !childKey.includes('/') : parentTag(childKey) === key))
    .map(([, info]) => info);
  return children.sort((a, b) =>
    compareByTitle({ title: tagName(a.path), id: a.path }, { title: tagName(b.path), id: b.path }),
  );
}

/** The notes tagged with `key` or any tag below it. */
export function notesInTag(index: TagIndex, notes: readonly Note[], key: string): Note[] {
  const ids = new Set<string>();
  for (const [otherKey, info] of index) {
    if (otherKey === key || otherKey.startsWith(`${key}/`)) for (const id of info.directNoteIds) ids.add(id);
  }
  return notes.filter((note) => ids.has(note.id));
}

/** A note on a tag page. `tags` are the exact tags it uses at or below the page's tag (empty in the top section). */
export interface TagEntry {
  note: Note;
  tags: string[];
}

export interface TagGroup {
  template: TemplateType;
  entries: TagEntry[];
}

export interface TagPage {
  name: string;
  /** The paths of the tag's ancestors, top-level first (empty for a top-level tag), each spelled as the index has it. */
  ancestors: string[];
  children: TagInfo[];
  /** Notes with exactly this tag, by template; empty when none. A tag with no children shows only this. */
  direct: TagGroup[];
  /** Notes with this tag or any below it, by template; empty unless the tag has children. */
  withSubtags: TagGroup[];
}

/** Entries by template, in template order, each sorted by title (sessions by number); templates with none are left out. */
function groupByTemplate(entries: readonly TagEntry[]): TagGroup[] {
  return TEMPLATE_TYPES.map((template) => ({
    template,
    entries: entries
      .filter((entry) => entry.note.template === template)
      .sort((a, b) => compareSessions(a.note, b.note)),
  })).filter((group) => group.entries.length > 0);
}

/** What a tag's page shows. `path` is as the link gave it; the index's spelling wins when it has one. */
export function tagPage(index: TagIndex, notes: readonly Note[], path: string): TagPage {
  const key = tagKey(path);
  const shown = index.get(key)?.path ?? path;
  const children = childTags(index, key);
  const directIds = new Set(index.get(key)?.directNoteIds ?? []);
  const direct = groupByTemplate(notes.filter((note) => directIds.has(note.id)).map((note) => ({ note, tags: [] })));
  const ancestors: string[] = [];
  for (let parent = parentTag(shown); parent !== undefined; parent = parentTag(parent)) {
    ancestors.unshift(index.get(tagKey(parent))?.path ?? parent);
  }
  const page = { name: tagName(shown), ancestors, children };
  if (children.length === 0) return { ...page, direct, withSubtags: [] };

  const entries = notesInTag(index, notes, key).map((note) => ({
    note,
    tags: noteTags(note)
      .filter((tag) => tagKey(tag) === key || tagKey(tag).startsWith(`${key}/`))
      .map((tag) => index.get(tagKey(tag))?.path ?? tag)
      .sort((a, b) => compareByTitle({ title: a, id: a }, { title: b, id: b })),
  }));
  return { ...page, direct, withSubtags: groupByTemplate(entries) };
}
