// The vault's notes, and finding them by name or path.

import { FRONTMATTER, parseFrontmatter, type FrontmatterEntry } from './frontmatter';
import { ALIAS_KEYS, normalizeKey } from './names';
import type { VaultFile } from './types';

export interface VaultNote {
  id: string;
  path: string;
  title: string;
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

export function stripMd(path: string): string {
  return path.replace(/\.md$/i, '');
}

export function frontmatterValues(entries: readonly FrontmatterEntry[], keys: readonly string[]): string[] {
  return entries.filter((entry) => keys.includes(normalizeKey(entry.key))).flatMap((entry) => entry.values);
}

export function readNote(file: VaultFile, id: string): VaultNote {
  const text = file.text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const match = FRONTMATTER.exec(text);
  const frontmatter = match ? parseFrontmatter(match[1] ?? '') : [];
  const parts = file.path.split('/');
  const title = stripMd(parts.at(-1) ?? file.path);

  // A `title:` property that differs from the file name is kept as an alias,
  // since links in the vault use the file name.
  const aliases = [...frontmatterValues(frontmatter, ALIAS_KEYS), ...frontmatterValues(frontmatter, ['title'])]
    .map((alias) => alias.replace(/^\[\[|\]\]$/g, '').trim())
    .filter((alias, index, all) => alias !== '' && alias !== title && all.indexOf(alias) === index);

  return {
    id,
    path: file.path,
    title,
    folders: parts.slice(0, -1),
    frontmatter,
    body: match ? text.slice(match[0].length) : text,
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
