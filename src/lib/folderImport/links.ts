// Links: [[wikilinks]] and [text](Note.md) links to notes in the vault become
// id links; links to missing notes stay [[Title]] (broken). Links to images
// that became maps become map links, and other embedded images become note
// images (`![](image:<id>)`).

import type { LinkRef } from '../../db/schema';
import { imageMarkdown } from '../noteImages';
import { serializeLink } from '../wikilinks';
import { outsideCode, replaceMatches } from './codeBlocks';
import type { VaultImportReport } from './types';
import { NOTE_EXTENSION } from './vaultFiles';
import { resolveTarget, stripMd, type Lookup, type VaultNote } from './vaultNotes';

/**
 * Either an Obsidian link, `[[target]]` / `![[target|display]]`, or a markdown
 * link, `[text](href)` / `![alt](<href> "title")`.
 */
const LINK = /(!?)\[\[([^[\]\n]+)\]\]|(!?)\[([^[\]\n]*)\]\(\s*(<[^>\n]*>|[^()\s]+)(?:\s+"[^"\n]*")?\s*\)/g;

/** Files that are attachments when no note has that name. */
const ATTACHMENT = /\.(png|jpe?g|gif|webp|avif|bmp|svg|pdf|mp3|wav|ogg|m4a|flac|mp4|webm|mov|canvas|excalidraw|base)$/i;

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

/** Finds the map made from the image a link target names, as seen from one note. */
export type MapFinder = (target: string, from: VaultNote) => string | undefined;

/** Finds the vault image a link target names and returns the id it is stored under in the note. */
export type NoteImageFinder = (target: string, from: VaultNote) => string | undefined;

/** Obsidian embeds may give a size in place of text: `![[portrait.png|200]]`, `|200x300`. */
const EMBED_SIZE = /^\d+(x\d+)?$/;

/** The targets of the links in `text` (outside code), in order: names or paths, as written. */
export function linkTargets(text: string): string[] {
  const targets: string[] = [];
  outsideCode(text, (prose) => {
    for (const match of prose.matchAll(LINK)) {
      const link = readLink(match);
      if (!link.external && link.target !== '') targets.push(link.target);
    }
    return prose;
  });
  return targets;
}

interface LinkConverter {
  convert(text: string): string;
  /** The note a field value links to, and whether the value is just that link. */
  fieldLink(value: string): { ref: LinkRef; whole: boolean } | undefined;
  /** Like `fieldLink`, for a link to an image that became a map. */
  fieldMapLink(value: string): { ref: LinkRef; whole: boolean } | undefined;
}

export function linkConverter(
  lookup: Lookup,
  from: VaultNote,
  report: VaultImportReport,
  findMap: MapFinder,
  findNoteImage: NoteImageFinder = () => undefined,
): LinkConverter {
  function replace(match: RegExpMatchArray): string {
    const link = readLink(match);
    const isMarkdownLink = match[2] === undefined;
    if (link.external) return match[0];
    if (link.target === '') {
      // `[[#Heading]]` or `[text](#heading)`: a link within the note. Keep its text.
      return isMarkdownLink ? match[0] : (link.display ?? link.heading ?? '');
    }

    const resolved = resolveTarget(lookup, link.target, from);
    const mapId = resolved ? undefined : findMap(link.target, from);
    if (mapId !== undefined) {
      report.resolvedLinks += 1;
      // An embed's text is its size (`![[map.png|400]]`) or a file name, so it shows the map's title instead.
      const display = match[1] === '!' || match[3] === '!' || link.escapedPipe ? undefined : cleanDisplay(link.display);
      return serializeLink(
        display === undefined
          ? { type: 'idLink', kind: 'map', id: mapId }
          : { type: 'idLink', kind: 'map', id: mapId, display },
      );
    }
    const isEmbed = match[1] === '!' || match[3] === '!';
    const imageId = !resolved && isEmbed ? findNoteImage(link.target, from) : undefined;
    if (imageId !== undefined) {
      const alt = cleanDisplay(link.display);
      return imageMarkdown(imageId, alt === undefined || EMBED_SIZE.test(alt) || link.escapedPipe ? '' : alt);
    }
    if (!resolved) {
      if (ATTACHMENT.test(link.target)) {
        report.attachments += 1;
        return `*(not imported: ${link.target.split('/').at(-1)})*`;
      }
      // Markdown links to other kinds of file (like .html) are left as they are.
      if (isMarkdownLink && /\.\w+$/.test(link.target) && !NOTE_EXTENSION.test(link.target)) return match[0];
      const title = stripMd(link.target.split('/').at(-1) ?? '')
        .replace(/[[\]|\n]/g, '')
        .trim();
      if (title === '') return match[0];
      report.brokenLinks.set(title, (report.brokenLinks.get(title) ?? 0) + 1);
      const display = link.escapedPipe ? undefined : cleanDisplay(link.display);
      return serializeLink(
        display === undefined ? { type: 'titleLink', title } : { type: 'titleLink', title, display },
      );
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

    fieldMapLink(value) {
      const match = [...value.matchAll(LINK)][0];
      const link = match && readLink(match);
      // Without a link, the value may be a file name, e.g. "Map: waterdeep.png".
      const target = link ? (link.external ? '' : link.target) : value.replace(/[*_]/g, '').trim();
      const id = target === '' ? undefined : findMap(target, from);
      if (id === undefined) return undefined;
      const rest = match ? value.replace(match[0], '') : '';
      return { ref: { kind: 'map', id }, whole: /^[\s,.;*_]*$/.test(rest) };
    },
  };
}
