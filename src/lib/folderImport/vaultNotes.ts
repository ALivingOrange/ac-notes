// The vault's notes, and finding them by name or path.

import { FRONTMATTER, parseFrontmatter, type FrontmatterEntry } from './frontmatter';
import { bodyFieldCandidates } from './fields';
import { ALIAS_KEYS, normalizeKey } from './names';
import type { VaultFile } from './types';
import { safeFileName } from './fileNames';
import { NOTE_EXTENSION } from './vaultFiles';

export interface VaultNote {
  id: string;
  path: string;
  title: string;
  /** The file name without its extension, when the title differs from it (links may use either). */
  fileName?: string;
  /** Folders from the vault root down, e.g. ["Lore", "History"]. */
  folders: string[];
  frontmatter: FrontmatterEntry[];
  /** The text after the frontmatter. */
  body: string;
  aliases: string[];
  modifiedAt?: number;
}

interface Resolved {
  note: VaultNote;
  matchedBy: 'title' | 'alias';
}

export interface Lookup {
  byPath: Map<string, VaultNote>;
  byName: Map<string, Resolved>;
}

/** Notion ends file and folder names with a space and 32 hex digits. */
const NOTION_SUFFIX = / [0-9a-f]{32}$/i;

/** A file or folder name without a Notion suffix. */
export function cleanName(name: string): string {
  return name.replace(NOTION_SUFFIX, '');
}

/** A path without its note extension, and without Notion suffixes on any part of it. */
export function stripMd(path: string): string {
  return path.replace(NOTE_EXTENSION, '').split('/').map(cleanName).join('/');
}

export function frontmatterValues(entries: readonly FrontmatterEntry[], keys: readonly string[]): string[] {
  return entries.filter((entry) => keys.includes(normalizeKey(entry.key))).flatMap((entry) => entry.values);
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Aliases written as lines in the text: `alias:: a, b`, `aliases: a, b`, and Logseq's `title:: X`. */
function bodyAliases(body: string): string[] {
  const lines = body.split('\n');
  return bodyFieldCandidates(lines).flatMap((candidate) => {
    const line = lines[candidate.lineIndex ?? 0] ?? '';
    const isTitle = candidate.key === 'title' && line.includes('::');
    return ALIAS_KEYS.includes(candidate.key) || isTitle ? candidate.values.flatMap((value) => value.split(',')) : [];
  });
}

export function readNote(file: VaultFile, id: string): VaultNote {
  const text = file.text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const match = FRONTMATTER.exec(text);
  const frontmatter = match ? parseFrontmatter(match[1] ?? '') : [];
  const parts = file.path.split('/');
  const fileName = stripMd(parts.at(-1) ?? file.path);
  // A `title:` property is the title when the file name is just that title made safe
  // ("Session 1- Ash" for "Session 1: Ash", maybe numbered); otherwise it is an alias.
  const [titleProperty] = frontmatterValues(frontmatter, ['title']);
  const safeTitle = titleProperty === undefined ? undefined : safeFileName(titleProperty);
  const isFileNameOf =
    safeTitle !== undefined &&
    (fileName === safeTitle || new RegExp(`^${escapeRegExp(safeTitle)} \\(\\d+\\)$`).test(fileName));
  const title = isFileNameOf && titleProperty !== undefined ? titleProperty : fileName;
  const folders = parts.slice(0, -1).map(cleanName);

  // A `title:` property that differs from the file name is kept as an alias,
  // since links in the vault use the file name.
  const body = match ? text.slice(match[0].length) : text;
  const aliases = [
    ...frontmatterValues(frontmatter, ALIAS_KEYS),
    ...frontmatterValues(frontmatter, ['title']),
    ...bodyAliases(body),
  ]
    .map((alias) => alias.replace(/^\[\[|\]\]$/g, '').trim())
    .filter(
      (alias, index, all) => alias !== '' && alias !== title && alias !== fileName && all.indexOf(alias) === index,
    );

  return {
    id,
    path: file.path,
    title,
    ...(title === fileName ? {} : { fileName }),
    folders,
    frontmatter,
    body,
    aliases,
    modifiedAt: file.modifiedAt,
  };
}

/**
 * Like Obsidian, a bare name matches note titles first, then aliases; when
 * several notes share a name, the one nearest the vault root wins (then the
 * first by path).
 */
export function buildLookup(notes: readonly VaultNote[]): Lookup {
  const ordered = [...notes].sort((a, b) => a.folders.length - b.folders.length || a.path.localeCompare(b.path));
  const byPath = new Map(ordered.map((note) => [stripMd(note.path).toLowerCase(), note]));
  const byName = new Map<string, Resolved>();
  for (const note of ordered) {
    const key = note.title.toLowerCase();
    if (!byName.has(key)) byName.set(key, { note, matchedBy: 'title' });
  }
  // A file name that differs from the title (a title with a ":" in it) still names the note.
  for (const note of ordered) {
    const key = note.fileName?.toLowerCase();
    if (key !== undefined && !byName.has(key)) byName.set(key, { note, matchedBy: 'title' });
  }
  for (const note of ordered) {
    for (const alias of note.aliases) {
      const key = alias.toLowerCase();
      if (!byName.has(key)) byName.set(key, { note, matchedBy: 'alias' });
    }
  }
  return { byPath, byName };
}

/** ["NPCs"] + "../Lore/Star Elves" → "Lore/Star Elves". */
export function joinPath(folders: readonly string[], relative: string): string {
  const parts = [...folders];
  for (const part of relative.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.' && part !== '') parts.push(part);
  }
  return parts.join('/');
}

/** Finds the note a link target (a name or a path, without `#heading`) points at. */
export function resolveTarget(lookup: Lookup, target: string, from: VaultNote): Resolved | undefined {
  const name = stripMd(target.trim().replace(/\\/g, '/'));
  if (name === '') return undefined;
  if (!name.includes('/')) return lookup.byName.get(name.toLowerCase());

  const byPath =
    lookup.byPath.get(joinPath(from.folders, name).toLowerCase()) ??
    lookup.byPath.get(joinPath([], name).toLowerCase());
  if (byPath) return { note: byPath, matchedBy: 'title' };
  return lookup.byName.get((name.split('/').at(-1) ?? '').toLowerCase());
}
