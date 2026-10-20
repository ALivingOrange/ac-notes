// Importing an Obsidian vault (a folder of markdown notes) as a new campaign.
//
// The result is a CampaignBackup, the same thing a backup .zip holds, so it is
// saved with importCampaign or written to a .zip (scripts/import-obsidian.ts).
// Maps, images, and other attachments are not imported.
//
// Vaults are organized in many different ways, so the importer applies a fixed
// list of rules and makes every note it can't place a `blank` note (they show
// up under "Needs a template"). The same files always give the same notes
// (invariant 5). In order:
//   - Template: the note's `type:` property, then its tags, then its folders
//     (closest first), then its file name, then which fields it has.
//   - Fields: frontmatter properties and `Key:: value`, `**Key:** value`,
//     `| Key | value |`, or `Key: value` lines, matched by name. A line that
//     became a field is removed from the body; everything else is kept.
//   - Links: [[wikilinks]] and [text](Note.md) links to notes in the vault
//     become id links. Links to missing notes stay as [[Title]] (broken).

import {
  newId as randomId,
  TEMPLATES,
  type Campaign,
  type FieldValue,
  type LinkRef,
  type Note,
  type TemplateType,
} from '../db/schema';
import type { CampaignBackup } from '../db/backup';
import { serializeLink } from './wikilinks';

/** One file from the vault. */
export interface VaultFile {
  /** Relative to the vault folder, with `/` separators, e.g. "NPCs/Mira.md". */
  path: string;
  text: string;
  /** Epoch milliseconds. Used as the note's created and updated time. */
  modifiedAt?: number;
}

export interface VaultImportOptions {
  campaignName: string;
  /** Time stamp for notes whose file has no `modifiedAt`. */
  now?: number;
  /** Tests pass a counter so ids are predictable. */
  newId?: () => string;
  /**
   * Templates chosen by hand, by file path (as in the report). They replace
   * the template the rules would pick, and fields are read for that template.
   */
  templates?: Readonly<Record<string, TemplateType>>;
}

/** What happened to one note, for the import summary. */
export interface ImportedNoteReport {
  path: string;
  title: string;
  template: TemplateType;
  /** Which rule picked the template, e.g. `folder "NPCs"`. */
  reason: string;
  /** Labels of the template fields that were filled in. */
  fields: string[];
}

export interface VaultImportReport {
  notes: ImportedNoteReport[];
  /** Markdown files that were left out, and why. */
  skipped: { path: string; reason: string }[];
  /** Links that now point at an imported note. */
  resolvedLinks: number;
  /** Targets of links that matched no note, with how many times each was linked. */
  brokenLinks: Map<string, number>;
  /** Embedded or linked images and other files, which aren't imported. */
  attachments: number;
}

export interface VaultImportResult {
  backup: CampaignBackup;
  report: VaultImportReport;
}

// ---------------------------------------------------------------------------
// Which files are notes
// ---------------------------------------------------------------------------

/** Where Obsidian's core Templates plugin and the Templater plugin keep their folder setting. */
const TEMPLATE_FOLDER_SETTINGS = [
  { file: '.obsidian/templates.json', key: 'folder' },
  { file: '.obsidian/plugins/templater-obsidian/data.json', key: 'templates_folder' },
];

/** Folder names treated as template folders even without a setting. */
const DEFAULT_TEMPLATE_FOLDER = /^_?templates?$/i;

function isMarkdown(path: string): boolean {
  return /\.md$/i.test(path) && !/\.excalidraw\.md$/i.test(path);
}

/** Whether the importer needs this file's text: notes, plus the settings that name the templates folder. */
export function shouldReadVaultFile(path: string): boolean {
  return isMarkdown(path) || TEMPLATE_FOLDER_SETTINGS.some((setting) => setting.file === path);
}

function trimSlashes(path: string): string {
  return path.replace(/^\/+|\/+$/g, '');
}

/** The folders that the vault's settings name as template folders. */
function configuredTemplateFolders(files: readonly VaultFile[]): string[] {
  const folders: string[] = [];
  for (const setting of TEMPLATE_FOLDER_SETTINGS) {
    const file = files.find((candidate) => candidate.path === setting.file);
    if (!file) continue;
    try {
      const value: unknown = JSON.parse(file.text)[setting.key];
      if (typeof value === 'string' && trimSlashes(value) !== '') folders.push(trimSlashes(value).toLowerCase());
    } catch {
      // A damaged settings file just means no configured folder.
    }
  }
  return folders;
}

/** Why a markdown file isn't imported, or undefined if it is. */
function skipReason(path: string, templateFolders: readonly string[]): string | undefined {
  const folders = path.split('/').slice(0, -1);
  if (folders.some((folder) => folder.startsWith('.'))) return 'hidden folder';
  if (/\.excalidraw\.md$/i.test(path)) return 'Excalidraw drawing';
  const lowerPath = path.toLowerCase();
  if (
    folders.some((folder) => DEFAULT_TEMPLATE_FOLDER.test(folder)) ||
    templateFolders.some((folder) => lowerPath.startsWith(`${folder}/`))
  ) {
    return 'templates folder';
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Frontmatter (the YAML block at the top of a note)
// ---------------------------------------------------------------------------

/** One top-level property. Lists keep their items; other values are a single string. */
interface FrontmatterEntry {
  key: string;
  values: string[];
}

const FRONTMATTER = /^---[ \t]*\n(?:([\s\S]*?)\n)?(?:---|\.\.\.)[ \t]*(?:\n|$)/;

/** Removes YAML quotes from a single value. */
function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"');
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

/** `[a, "b, c", d]` → ["a", "b, c", "d"]. Commas inside quotes don't split. */
function splitFlowList(inner: string): string[] {
  return (inner.match(/"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^,]+/g) ?? []).map(unquote).filter((item) => item !== '');
}

/**
 * Reads the small part of YAML that notes use: `key: value`, `key: [a, b]`,
 * `key:` followed by `- item` lines, and `|`/`>` blocks. Anything else nested
 * under a key is kept as its trimmed lines, so no text is lost.
 */
function parseFrontmatter(yaml: string): FrontmatterEntry[] {
  const lines = yaml.split('\n');
  const entries: FrontmatterEntry[] = [];
  let index = 0;
  while (index < lines.length) {
    const match = /^([^\s#:-][^:]*?)\s*:(?:[ \t]+(.*?))?\s*$/.exec(lines[index] ?? '');
    index += 1;
    if (!match) continue;

    const block: string[] = [];
    while (index < lines.length && /^(?:\s+\S|-\s)/.test(lines[index] ?? '')) {
      block.push(lines[index] ?? '');
      index += 1;
    }

    const inline = match[2] ?? '';
    let values: string[];
    if (/^[|>][+-]?$/.test(inline)) {
      values = [block.map((line) => line.trim()).join(inline.startsWith('|') ? '\n' : ' ')];
    } else if (inline.startsWith('[') && !inline.startsWith('[[') && inline.endsWith(']')) {
      values = splitFlowList(inline.slice(1, -1));
    } else if (inline !== '') {
      values = [unquote(inline)];
    } else {
      values = block.map((line) => unquote(line.trim().replace(/^-\s*/, '')));
    }
    entries.push({ key: (match[1] ?? '').trim(), values: values.filter((value) => value !== '') });
  }
  return entries;
}

// ---------------------------------------------------------------------------
// Names: which folders, tags, and fields mean what
// ---------------------------------------------------------------------------

type DetectableTemplate = Exclude<TemplateType, 'blank'>;

/** Folder names, tags, and `type:` values that name a template. Matched whole, or by their last word. */
const TEMPLATE_NAMES: Record<DetectableTemplate, string[]> = {
  npc: [
    'npc', 'npcs', 'character', 'characters', 'person', 'persons', 'people', 'pc', 'pcs', 'cast',
    'villain', 'villains', 'ally', 'allies', 'contact', 'contacts', 'companion', 'companions',
  ],
  location: [
    'location', 'locations', 'place', 'places', 'geography', 'region', 'regions', 'city', 'cities',
    'town', 'towns', 'village', 'villages', 'settlement', 'settlements', 'dungeon', 'dungeons',
    'building', 'buildings', 'landmark', 'landmarks', 'area', 'areas', 'country', 'countries',
    'kingdom', 'kingdoms', 'nation', 'nations', 'realm', 'realms', 'shop', 'shops', 'tavern',
    'taverns', 'inn', 'inns', 'poi', 'point of interest', 'points of interest',
  ],
  faction: [
    'faction', 'factions', 'organization', 'organizations', 'organisation', 'organisations', 'org',
    'orgs', 'group', 'groups', 'guild', 'guilds', 'cult', 'cults', 'clan', 'clans', 'company',
    'companies', 'government', 'governments',
  ],
  item: [
    'item', 'items', 'equipment', 'gear', 'loot', 'treasure', 'treasures', 'artifact', 'artifacts',
    'artefact', 'artefacts', 'weapon', 'weapons', 'armor', 'armour', 'relic', 'relics', 'inventory',
  ],
  session: [
    'session', 'sessions', 'session note', 'session notes', 'session log', 'session logs', 'log',
    'logs', 'journal', 'journals', 'recap', 'recaps', 'adventure log',
  ],
  lore: [
    'lore', 'history', 'histories', 'legend', 'legends', 'myth', 'myths', 'mythology', 'religion',
    'religions', 'god', 'gods', 'deity', 'deities', 'pantheon', 'cosmology', 'plane', 'planes',
    'worldbuilding',
  ],
};

/**
 * Folder names that hold notes which fit no template. A note whose closest
 * named folder is one of these stays blank, instead of taking a template from
 * a folder further up.
 */
const NON_TEMPLATE_NAMES = [
  'bestiary', 'monster', 'monsters', 'creature', 'creatures', 'rules', 'mechanics', 'spell',
  'spells', 'class', 'classes', 'race', 'races', 'species', 'attachments', 'assets', 'images',
];

/** Lower case, and anything that isn't a letter or digit becomes one space. Numbers alone are dropped. */
function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '' && !/^\d+$/.test(word));
}

/** A template, null for a known non-template name, or undefined if the name means nothing. */
function templateForName(name: string): DetectableTemplate | null | undefined {
  const nameWords = words(name);
  const candidates = [nameWords.join(' '), nameWords.at(-1) ?? ''];
  for (const candidate of candidates) {
    for (const template of Object.keys(TEMPLATE_NAMES) as DetectableTemplate[]) {
      if (TEMPLATE_NAMES[template].includes(candidate)) return template;
    }
    if (NON_TEMPLATE_NAMES.includes(candidate)) return null;
  }
  return undefined;
}

/** Field names, as `normalizeKey` returns them, that fill each template field. */
const FIELD_NAMES: Record<DetectableTemplate, Record<string, string[]>> = {
  npc: {
    location: ['location', 'current location', 'home', 'lives in', 'residence', 'based in', 'hometown', 'whereabouts'],
    faction: ['faction', 'factions', 'affiliation', 'affiliations', 'organization', 'organisation', 'allegiance', 'member of', 'guild'],
    status: ['status', 'condition'],
  },
  location: {
    parentLocation: ['parent', 'parent location', 'located in', 'part of', 'within', 'region', 'location', 'country', 'kingdom'],
  },
  faction: {
    headquarters: ['headquarters', 'hq', 'base', 'base of operations', 'seat', 'based in', 'location', 'home'],
    leader: ['leader', 'leaders', 'led by', 'head', 'ruler', 'boss', 'leadership'],
  },
  item: {
    owner: ['owner', 'owned by', 'current owner', 'holder', 'wielder', 'carried by', 'bearer'],
    location: ['location', 'current location', 'found in', 'found at', 'kept in', 'whereabouts'],
  },
  session: {
    date: ['date', 'session date', 'played on', 'date played', 'real date', 'irl date'],
  },
  lore: {},
};

/**
 * Field names that only one kind of note tends to have. Used to pick a
 * template when nothing else did; a note whose fields point at two templates
 * equally stays blank.
 */
const SIGNATURE_FIELDS: Record<DetectableTemplate, string[]> = {
  npc: ['race', 'class', 'occupation', 'profession', 'pronouns', 'gender', 'faction', 'affiliation', 'allegiance'],
  location: ['population', 'terrain', 'climate', 'government', 'parent location', 'located in'],
  faction: ['leader', 'leaders', 'headquarters', 'hq', 'members', 'base of operations'],
  item: ['rarity', 'attunement', 'requires attunement', 'owner', 'owned by', 'wielder', 'item type'],
  session: ['session date', 'session number', 'players present', 'date played'],
  lore: [],
};

/** Frontmatter properties that say what kind of note this is. */
const TYPE_KEYS = ['type', 'category', 'template', 'kind', 'note type', 'notetype'];
const TAG_KEYS = ['tags', 'tag'];
const ALIAS_KEYS = ['aliases', 'alias'];
/** Frontmatter properties about how Obsidian shows the note, dropped on import. */
const DISPLAY_KEYS = ['cssclass', 'cssclasses', 'publish', 'permalink', 'obsidianuimode', 'banner', 'icon'];

/** "**Parent_Location**" → "parent location". */
function normalizeKey(key: string): string {
  return key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[*`]/g, '')
    .replace(/[\s_-]+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------------------
// Code blocks (left alone by every rule below)
// ---------------------------------------------------------------------------

const CODE = /^(```|~~~)[\s\S]*?(?:^\1[^\n]*$|(?![\s\S]))|`[^`\n]+`/gm;

/** Like String.replace with a function, but the function gets the whole match array. */
function replaceMatches(text: string, pattern: RegExp, replace: (match: RegExpMatchArray) => string): string {
  let result = '';
  let start = 0;
  for (const match of text.matchAll(pattern)) {
    result += text.slice(start, match.index) + replace(match);
    start = match.index + match[0].length;
  }
  return result + text.slice(start);
}

/** Applies `change` to the parts of `text` that aren't code blocks or inline code. */
function outsideCode(text: string, change: (prose: string) => string): string {
  let result = '';
  let start = 0;
  for (const match of text.matchAll(CODE)) {
    result += change(text.slice(start, match.index)) + match[0];
    start = match.index + match[0].length;
  }
  return result + change(text.slice(start));
}

// ---------------------------------------------------------------------------
// The vault's notes, and finding them by name or path
// ---------------------------------------------------------------------------

interface VaultNote {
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

interface Lookup {
  byPath: Map<string, VaultNote>;
  byName: Map<string, Resolved>;
}

function stripMd(path: string): string {
  return path.replace(/\.md$/i, '');
}

function frontmatterValues(entries: readonly FrontmatterEntry[], keys: readonly string[]): string[] {
  return entries.filter((entry) => keys.includes(normalizeKey(entry.key))).flatMap((entry) => entry.values);
}

function readNote(file: VaultFile, id: string): VaultNote {
  const text = file.text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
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
function buildLookup(notes: readonly VaultNote[]): Lookup {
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
function joinPath(folders: readonly string[], relative: string): string {
  const parts = [...folders];
  for (const part of relative.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.' && part !== '') parts.push(part);
  }
  return parts.join('/');
}

/** Finds the note a link target (a name or a path, without `#heading`) points at. */
function resolveTarget(lookup: Lookup, target: string, from: VaultNote): Resolved | undefined {
  const name = stripMd(target.trim().replace(/\\/g, '/'));
  if (name === '') return undefined;
  if (!name.includes('/')) return lookup.byName.get(name.toLowerCase());

  const byPath =
    lookup.byPath.get(joinPath(from.folders, name).toLowerCase()) ??
    lookup.byPath.get(joinPath([], name).toLowerCase());
  if (byPath) return { note: byPath, matchedBy: 'title' };
  return lookup.byName.get((name.split('/').at(-1) ?? '').toLowerCase());
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

/**
 * Either an Obsidian link, `[[target]]` / `![[target|display]]`, or a markdown
 * link, `[text](href)` / `![alt](<href> "title")`.
 */
const LINK =
  /(!?)\[\[([^[\]\n]+)\]\]|(!?)\[([^[\]\n]*)\]\(\s*(<[^>\n]*>|[^()\s]+)(?:\s+"[^"\n]*")?\s*\)/g;

/** Files that are attachments when no note has that name. */
const ATTACHMENT =
  /\.(png|jpe?g|gif|webp|avif|bmp|svg|pdf|mp3|wav|ogg|m4a|flac|mp4|webm|mov|canvas|excalidraw|base)$/i;

/** A link as written in the vault, before it is resolved. */
interface WrittenLink {
  /** A name or path, with any `#heading` removed. Empty for a link within the same note. */
  target: string;
  display?: string;
  heading?: string;
  /** Written as `[[a\|b]]`, the escaped form used inside tables. */
  escapedPipe: boolean;
  /** A markdown link to something that is not a note (a website, `mailto:`, ...). */
  external: boolean;
}

function readLink(match: RegExpMatchArray): WrittenLink {
  if (match[2] !== undefined) {
    const inner = match[2];
    const pipe = inner.indexOf('|');
    const escapedPipe = pipe > 0 && inner[pipe - 1] === '\\';
    const targetPart = pipe === -1 ? inner : inner.slice(0, escapedPipe ? pipe - 1 : pipe);
    const display = pipe === -1 ? undefined : inner.slice(pipe + 1).trim() || undefined;
    const [target = '', heading] = targetPart.split('#');
    return { target: target.trim(), display, heading, escapedPipe, external: false };
  }

  let href = (match[5] ?? '').replace(/^<|>$/g, '');
  const external = /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//');
  try {
    href = decodeURI(href);
  } catch {
    // Leave badly escaped links as written.
  }
  const [target = '', heading] = href.split('#');
  return { target, display: match[4]?.trim() || undefined, heading, escapedPipe: false, external };
}

/** Text the stored link syntax can't hold is dropped from display text. */
function cleanDisplay(display: string | undefined): string | undefined {
  const cleaned = display?.replace(/[[\]\n]/g, '').trim();
  return cleaned === '' ? undefined : cleaned;
}

interface LinkConverter {
  convert(text: string): string;
  /** The note a field value links to, and whether the value is just that link. */
  fieldLink(value: string): { ref: LinkRef; whole: boolean } | undefined;
}

function linkConverter(lookup: Lookup, from: VaultNote, report: VaultImportReport): LinkConverter {
  function replace(match: RegExpMatchArray): string {
    const link = readLink(match);
    const isMarkdownLink = match[2] === undefined;
    if (link.external) return match[0];
    if (link.target === '') {
      // `[[#Heading]]` or `[text](#heading)`: a link within the note. Keep its text.
      return isMarkdownLink ? match[0] : link.display ?? link.heading ?? '';
    }

    const resolved = resolveTarget(lookup, link.target, from);
    if (!resolved) {
      if (ATTACHMENT.test(link.target)) {
        report.attachments += 1;
        return `*(not imported: ${link.target.split('/').at(-1)})*`;
      }
      // Markdown links to other kinds of file (like .html) are left as they are.
      if (isMarkdownLink && /\.\w+$/.test(link.target) && !/\.md$/i.test(link.target)) return match[0];
      const title = stripMd(link.target.split('/').at(-1) ?? '').replace(/[[\]|\n]/g, '').trim();
      if (title === '') return match[0];
      report.brokenLinks.set(title, (report.brokenLinks.get(title) ?? 0) + 1);
      const display = link.escapedPipe ? undefined : cleanDisplay(link.display);
      return serializeLink(display === undefined ? { type: 'titleLink', title } : { type: 'titleLink', title, display });
    }

    // Embeds (`![[Note]]`) become plain links: the app can't show one note inside another.
    report.resolvedLinks += 1;
    let display = link.escapedPipe ? undefined : cleanDisplay(link.display);
    // Showing the title (rather than fixed text) keeps the link up to date when the note is renamed.
    if (display === resolved.note.title) display = undefined;
    // Linking through an alias keeps the alias as the visible text, as in the editor.
    if (display === undefined && resolved.matchedBy === 'alias' && !link.escapedPipe) display = link.target;
    const { id } = resolved.note;
    return serializeLink(
      display === undefined ? { type: 'idLink', kind: 'note', id } : { type: 'idLink', kind: 'note', id, display },
    );
  }

  return {
    convert: (text) => outsideCode(text, (prose) => replaceMatches(prose, LINK, replace)),

    fieldLink(value) {
      const match = [...value.matchAll(LINK)][0];
      if (match) {
        const link = readLink(match);
        const resolved = link.external ? undefined : resolveTarget(lookup, link.target, from);
        if (!resolved) return undefined;
        const rest = value.replace(match[0], '');
        return { ref: { kind: 'note', id: resolved.note.id }, whole: /^[\s,.;*_]*$/.test(rest) };
      }
      // A plain name that is exactly a note's title or alias, e.g. "Location: Waterdeep".
      const resolved = lookup.byName.get(value.replace(/[*_]/g, '').trim().toLowerCase());
      return resolved && { ref: { kind: 'note', id: resolved.note.id }, whole: true };
    },
  };
}

// ---------------------------------------------------------------------------
// Fields and tags in the body
// ---------------------------------------------------------------------------

/** A `key: value` found in the frontmatter or on one line of the body. */
interface FieldCandidate {
  key: string;
  values: string[];
  frontmatterIndex?: number;
  lineIndex?: number;
}

/** Ways of writing a field on one line, tried in order. Group 1 is the key, group 2 the value. */
const FIELD_LINES = [
  // Dataview: `Key:: value`
  /^\s*(?:[-*+]\s+)?([^:\n[\]]{1,40}?)::\s*(.*)$/,
  // `**Key:** value` or `**Key**: value` (also with __)
  /^\s*(?:[-*+]\s+)?(?:\*\*|__)([^*_:\n]{1,40}?)(?::(?:\*\*|__)|(?:\*\*|__):)\s*(.*)$/,
  // A two-column table row: `| Key | value |`
  /^\s*\|\s*([^|:\n]{1,40}?):?\s*\|\s*([^|]*?)\s*\|\s*$/,
  // Plain `Key: value`, where the key is a few words
  /^\s*(?:[-*+]\s+)?(\p{L}[\p{L}\p{N} '’/&-]{0,39}?):\s+(\S.*)$/u,
];

function bodyFieldCandidates(lines: readonly string[]): FieldCandidate[] {
  const candidates: FieldCandidate[] = [];
  let inCode = false;
  lines.forEach((line, lineIndex) => {
    if (/^\s*(```|~~~)/.test(line)) inCode = !inCode;
    if (inCode) return;
    for (const pattern of FIELD_LINES) {
      const match = pattern.exec(line);
      const key = normalizeKey(match?.[1] ?? '');
      if (match && /\p{L}/u.test(key)) {
        candidates.push({ key, values: [(match[2] ?? '').trim()], lineIndex });
        return;
      }
    }
  });
  return candidates;
}

/** `#tag` and `#nested/tag` in the text, outside code. Headings (`# Title`) and `#123` aren't tags. */
function inlineTags(body: string): string[] {
  const prose = body.replace(CODE, ' ');
  return [...prose.matchAll(/(?:^|[\s(,])#([\p{L}_][\p{L}\p{N}_/-]*)/gu)].map((match) => match[1] ?? '');
}

const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_DIVIDER = /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/;

/**
 * Whether line `index` is the header or divider of a table whose rows all
 * became fields, so that no empty table is left behind.
 */
function isEmptiedTableHeader(lines: readonly string[], index: number, consumed: ReadonlySet<number | undefined>): boolean {
  const divider = TABLE_DIVIDER.test(lines[index] ?? '') ? index : index + 1;
  if (!TABLE_DIVIDER.test(lines[divider] ?? '') || !TABLE_ROW.test(lines[divider - 1] ?? '')) return false;
  let row = divider + 1;
  if (!consumed.has(row)) return false;
  while (TABLE_ROW.test(lines[row] ?? '')) {
    if (!consumed.has(row)) return false;
    row += 1;
  }
  return true;
}

/** `**bold**` markers and surrounding space removed from a text value. */
function cleanText(value: string): string {
  return value.replace(/^(\*\*|__)|(\*\*|__)$/g, '').trim();
}

// ---------------------------------------------------------------------------
// Picking a template
// ---------------------------------------------------------------------------

interface Detection {
  template: TemplateType;
  reason: string;
}

const SESSION_FILE_NAME = /^(?:session|sess|episode|ep)\b\.?\s*#?\d*|^\d{4}-\d{2}-\d{2}$/i;

function detectTemplate(note: VaultNote, tags: readonly string[], candidates: readonly FieldCandidate[]): Detection {
  for (const value of frontmatterValues(note.frontmatter, TYPE_KEYS)) {
    const template = templateForName(value);
    if (template) return { template, reason: `property "${value}"` };
    if (template === null) return { template: 'blank', reason: `property "${value}" isn't a template` };
  }

  for (const tag of tags) {
    for (const part of tag.split('/')) {
      const template = templateForName(part);
      if (template) return { template, reason: `tag #${tag}` };
    }
  }

  for (const folder of [...note.folders].reverse()) {
    const template = templateForName(folder);
    if (template) return { template, reason: `folder "${folder}"` };
    if (template === null) return { template: 'blank', reason: `folder "${folder}" isn't a template` };
  }

  if (SESSION_FILE_NAME.test(note.title)) return { template: 'session', reason: 'file name' };

  const keys = new Set(candidates.map((candidate) => candidate.key));
  const scores = (Object.keys(SIGNATURE_FIELDS) as DetectableTemplate[])
    .map((template) => ({ template, fields: SIGNATURE_FIELDS[template].filter((key) => keys.has(key)) }))
    .filter((score) => score.fields.length > 0)
    .sort((a, b) => b.fields.length - a.fields.length);
  const [best, runnerUp] = scores;
  if (best && best.fields.length !== runnerUp?.fields.length) {
    return { template: best.template, reason: `fields ${best.fields.join(', ')}` };
  }

  return { template: 'blank', reason: scores.length > 1 ? 'fields fit several templates' : 'nothing matched' };
}

// ---------------------------------------------------------------------------
// Turning one vault note into a Note
// ---------------------------------------------------------------------------

/** Rewrites Obsidian callouts (`> [!note]- Title`) as a bold label, since the app has no callouts. */
function convertCallouts(text: string): string {
  return outsideCode(text, (prose) =>
    prose.replace(/^(\s*>\s*)\[!(\w+)\][+-]?[ \t]*(.*)$/gm, (_line, quote: string, kind: string, title: string) => {
      const label = kind.charAt(0).toUpperCase() + kind.slice(1).toLowerCase();
      return title.trim() === '' ? `${quote}**${label}**` : `${quote}**${label}:** ${title.trim()}`;
    }),
  );
}

function convertNote(
  note: VaultNote,
  lookup: Lookup,
  campaignId: string,
  now: number,
  report: VaultImportReport,
  chosenTemplate: TemplateType | undefined,
): Note {
  const links = linkConverter(lookup, note, report);
  const lines = note.body.split('\n');
  const candidates: FieldCandidate[] = [
    ...note.frontmatter.map((entry, frontmatterIndex) => ({
      key: normalizeKey(entry.key),
      values: entry.values,
      frontmatterIndex,
    })),
    ...bodyFieldCandidates(lines),
  ];
  const tags = [
    ...frontmatterValues(note.frontmatter, TAG_KEYS).flatMap((value) => value.split(/[\s,]+/)),
    ...inlineTags(note.body),
  ]
    .map((tag) => tag.replace(/^#/, ''))
    .filter((tag) => tag !== '');
  const detection: Detection = chosenTemplate
    ? { template: chosenTemplate, reason: 'chosen on import' }
    : detectTemplate(note, tags, candidates);
  const { template } = detection;

  // Fill each template field from the first candidate with a matching name.
  const fields: Record<string, FieldValue> = {};
  const used = new Set<FieldCandidate>();
  const consumed = new Set<FieldCandidate>();
  const fieldNames = template === 'blank' ? {} : FIELD_NAMES[template];
  for (const field of TEMPLATES[template]) {
    const names = fieldNames[field.key] ?? [];
    for (const candidate of candidates) {
      if (used.has(candidate) || !names.includes(candidate.key)) continue;
      if (field.type === 'text') {
        const value = cleanText(candidate.values.join(', '));
        if (value === '') continue;
        fields[field.key] = value;
        used.add(candidate);
        consumed.add(candidate);
        break;
      }
      const link = candidate.values.map((value) => links.fieldLink(value)).find((found) => found !== undefined);
      if (!link) continue;
      fields[field.key] = link.ref;
      used.add(candidate);
      // A line with more than the link on it stays in the body, so nothing is lost.
      if (link.whole && candidate.values.length === 1) consumed.add(candidate);
      break;
    }
  }
  const dateInName = /\d{4}-\d{2}-\d{2}/.exec(note.title);
  if (template === 'session' && fields.date === undefined && dateInName) fields.date = dateInName[0];

  // Properties that weren't used are kept at the top of the body as `**Key:** value` lines.
  const typeUsed = detection.reason.startsWith('property') && template !== 'blank';
  const keptProperties = note.frontmatter
    .filter((entry, index) => {
      const key = normalizeKey(entry.key);
      const candidate = candidates.find((c) => c.frontmatterIndex === index);
      return (
        entry.values.length > 0 &&
        !(candidate && consumed.has(candidate)) &&
        !ALIAS_KEYS.includes(key) &&
        key !== 'title' &&
        !DISPLAY_KEYS.includes(key) &&
        !(typeUsed && TYPE_KEYS.includes(key))
      );
    })
    .map((entry) => {
      const isTags = TAG_KEYS.includes(normalizeKey(entry.key));
      const values = isTags ? entry.values.map((tag) => `#${tag.replace(/^#/, '')}`).join(' ') : entry.values.join(', ');
      return `**${entry.key}:** ${values}`;
    });

  const consumedLines = new Set([...consumed].map((candidate) => candidate.lineIndex));
  const bodyText = lines
    .filter((_line, index) => !consumedLines.has(index) && !isEmptiedTableHeader(lines, index, consumedLines))
    .join('\n');
  const combined = keptProperties.length > 0 ? `${keptProperties.join('\n')}\n\n${bodyText}` : bodyText;
  const body = convertCallouts(links.convert(combined))
    .replace(/^(?:[ \t]*\n)+/, '')
    .trimEnd();

  report.notes.push({
    path: note.path,
    title: note.title,
    template,
    reason: detection.reason,
    fields: TEMPLATES[template].filter((field) => fields[field.key] !== undefined).map((field) => field.label),
  });

  const time = note.modifiedAt ?? now;
  return {
    id: note.id,
    campaignId,
    title: note.title,
    aliases: note.aliases,
    template,
    fields,
    body,
    createdAt: time,
    updatedAt: time,
  };
}

// ---------------------------------------------------------------------------
// The whole vault
// ---------------------------------------------------------------------------

/** The parts of a File that reading a chosen folder needs. */
export type FolderFile = Pick<File, 'webkitRelativePath' | 'lastModified' | 'text'>;

/**
 * Reads the files of a folder chosen with `<input type="file" webkitdirectory>`.
 * Their paths start with the folder's name, which becomes the campaign name
 * and is removed from the paths.
 */
export async function readVaultFolder(files: readonly FolderFile[]): Promise<{ name: string; files: VaultFile[] }> {
  const vaultFiles: VaultFile[] = [];
  let name = '';
  for (const file of files) {
    const [folder = '', ...rest] = file.webkitRelativePath.split('/');
    name ||= folder;
    const path = rest.join('/');
    if (shouldReadVaultFile(path)) vaultFiles.push({ path, text: await file.text(), modifiedAt: file.lastModified });
  }
  return { name, files: vaultFiles };
}

/**
 * Turns a vault into a new campaign. `files` should hold every file for which
 * `shouldReadVaultFile` is true; anything else is ignored.
 */
export function importVault(files: readonly VaultFile[], options: VaultImportOptions): VaultImportResult {
  const newId = options.newId ?? randomId;
  const now = options.now ?? Date.now();
  const report: VaultImportReport = {
    notes: [],
    skipped: [],
    resolvedLinks: 0,
    brokenLinks: new Map(),
    attachments: 0,
  };

  const templateFolders = configuredTemplateFolders(files);
  const sorted = files
    .map((file) => ({ ...file, path: trimSlashes(file.path.replace(/\\/g, '/')) }))
    .filter((file) => isMarkdown(file.path) || /\.excalidraw\.md$/i.test(file.path))
    .sort((a, b) => a.path.localeCompare(b.path));

  const campaign: Campaign = { id: newId(), name: options.campaignName, favoriteNoteIds: [], recentNoteIds: [] };
  const vaultNotes: VaultNote[] = [];
  for (const file of sorted) {
    const reason = skipReason(file.path, templateFolders);
    if (reason) report.skipped.push({ path: file.path, reason });
    else vaultNotes.push(readNote(file, newId()));
  }

  const lookup = buildLookup(vaultNotes);
  const notes = vaultNotes.map((note) =>
    convertNote(note, lookup, campaign.id, now, report, options.templates?.[note.path]),
  );

  return {
    backup: { exportedAt: new Date(now).toISOString(), campaign, notes, maps: [], pins: [], images: [] },
    report,
  };
}
