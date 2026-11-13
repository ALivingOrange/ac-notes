// Exporting a campaign as a folder of Markdown files that the importer reads
// back (see index.ts): one file per note in a folder per template, the maps as
// image files in Maps/, and the pictures notes use in Note images/.
//
//   NPCs/Volo.md        frontmatter (type, aliases, tags, fields, image), then the body
//   Maps/Port Vell.svg  read as a map because of its folder
//   Note images/<id>.png
//
// Everything is plain data: `campaignToMarkdown` returns the files, and
// src/db/markdownExport.ts zips them. Pins, favorites, and recents don't fit
// in Markdown and are left out; "Export campaign" keeps everything.

import type { CampaignBackup } from '../../db/backup';
import {
  isLinkRef,
  TEMPLATE_PLURALS,
  TEMPLATES,
  type CampaignMap,
  type FieldValue,
  type LinkRef,
  type Note,
} from '../../db/schema';
import { DELETED_LABEL } from '../format';
import { mainImageId } from '../noteImages';
import { noteTags } from '../tags';
import { parseBody, serializeLink, type BodySegment } from '../wikilinks';
import { uniqueFileNames } from './fileNames';
import { NOTE_IMAGE_FOLDER } from './maps';
import { imageExtension } from './vaultFiles';

export const MAPS_FOLDER = 'Maps';

/** One file of the export. Image bytes are a Blob, so this stays free of async work. */
export interface MarkdownFile {
  /** Relative to the export's top folder, with `/` separators. */
  path: string;
  data: string | Blob;
}

function oldestFirst<T extends { createdAt: number; id: string }>(records: readonly T[]): T[] {
  return [...records].sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}

/** A YAML double-quoted string on one line. `parseFrontmatter` reads it back. */
function quote(text: string): string {
  return `"${text
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\s*\n\s*/g, ' ')}"`;
}

function frontmatterList(key: string, values: readonly string[]): string[] {
  return values.length === 0 ? [] : [`${key}:`, ...values.map((value) => `  - ${quote(value)}`)];
}

interface MapName {
  /** From the export's top folder, with the extension. */
  path: string;
  title: string;
  /** The file name without the extension. */
  name: string;
}

/** Where each record went, so links can be written as file names. */
interface Names {
  note: ReadonlyMap<string, { name: string; title: string }>;
  map: ReadonlyMap<string, MapName>;
  /** Image id → path from the export's top folder. */
  image: ReadonlyMap<string, string>;
}

/** `[[id:…]]` and `[[map:…]]` links as file-name links; a link to something deleted becomes plain text. */
function exportBody(body: string, names: Names): string {
  const segments = parseBody(body).map((segment): BodySegment => {
    if (segment.type !== 'idLink') return segment;
    if (segment.kind === 'map') {
      const map = names.map.get(segment.id);
      if (!map) return { type: 'text', text: DELETED_LABEL.map };
      // No display text is needed when the file name is the title (so the title stays current in the app).
      const display = segment.display ?? (map.name === map.title ? undefined : map.title);
      return serializedLink(map.path, display);
    }
    const note = names.note.get(segment.id);
    if (!note) return { type: 'text', text: DELETED_LABEL.note };
    return serializedLink(note.name, segment.display ?? (note.name === note.title ? undefined : note.title));
  });
  const text = segments.map((segment) => (segment.type === 'text' ? segment.text : serializeLink(segment))).join('');
  // A picture is `![alt](image:<id>)` in the app; in the export it is a file next to the notes.
  return text.replace(/!\[([^\]\n]*)\]\(image:([0-9a-f-]{36})\)/g, (_match, alt: string, id: string) => {
    const path = names.image.get(id);
    // <…> allows the space in "Note images".
    return path === undefined ? alt : `![${alt}](<../${path}>)`;
  });
}

function serializedLink(target: string, display: string | undefined): BodySegment {
  return display === undefined ? { type: 'titleLink', title: target } : { type: 'titleLink', title: target, display };
}

/** A link field's value as a quoted wikilink, or undefined if its target is gone. */
function linkFieldValue(value: LinkRef, names: Names): string | undefined {
  const target = value.kind === 'map' ? names.map.get(value.id)?.path : names.note.get(value.id)?.name;
  return target === undefined ? undefined : quote(`[[${target}]]`);
}

function noteFrontmatter(note: Note, fileName: string, names: Names): string {
  const lines = [`type: ${quote(note.template)}`];
  if (fileName !== note.title) lines.push(`title: ${quote(note.title)}`);
  lines.push(...frontmatterList('aliases', note.aliases));
  lines.push(...frontmatterList('tags', noteTags(note)));
  for (const field of TEMPLATES[note.template]) {
    const value: FieldValue | undefined = note.fields[field.key];
    if (value === undefined) continue;
    if (field.type === 'text') {
      if (typeof value === 'string' && value !== '') lines.push(`${field.label}: ${quote(value)}`);
    } else if (isLinkRef(value)) {
      const linked = linkFieldValue(value, names);
      if (linked !== undefined) lines.push(`${field.label}: ${linked}`);
    }
  }
  const imageId = mainImageId(note.fields);
  const imagePath = imageId === undefined ? undefined : names.image.get(imageId);
  if (imagePath !== undefined) lines.push(`image: ${quote(`[[${imagePath}]]`)}`);
  return `---\n${lines.join('\n')}\n---\n`;
}

/** The files of the Markdown export of one campaign. */
export function campaignToMarkdown(backup: CampaignBackup): MarkdownFile[] {
  const files: MarkdownFile[] = [];
  const blobs = new Map(backup.images.map((image) => [image.id, image.blob]));

  // Maps: only those whose picture is stored and is an image type the importer reads.
  const maps: CampaignMap[] = oldestFirst(backup.maps).filter((map) => {
    const type = blobs.get(map.imageBlobId)?.type;
    return type !== undefined && imageExtension(type) !== undefined;
  });
  const mapNames = uniqueFileNames(maps.map((map) => map.title));
  const mapIndex = new Map<string, MapName>();
  maps.forEach((map, index) => {
    const name = mapNames[index] ?? map.title;
    const blob = blobs.get(map.imageBlobId);
    const path = `${MAPS_FOLDER}/${name}.${imageExtension(blob?.type ?? '')}`;
    mapIndex.set(map.id, { path, title: map.title, name });
    if (blob) files.push({ path, data: blob });
  });

  // Note pictures: the ones a note body shows or a note uses as its main image.
  const notes = oldestFirst(backup.notes);
  const wanted = new Set<string>();
  for (const note of notes) {
    for (const [, id] of note.body.matchAll(/image:([0-9a-f-]{36})/g)) wanted.add(id ?? '');
    const main = mainImageId(note.fields);
    if (main !== undefined) wanted.add(main);
  }
  const imageIndex = new Map<string, string>();
  for (const image of backup.images) {
    const extension = imageExtension(image.blob.type);
    if (!wanted.has(image.id) || extension === undefined) continue;
    const path = `${NOTE_IMAGE_FOLDER}/${image.id}.${extension}`;
    imageIndex.set(image.id, path);
    files.push({ path, data: image.blob });
  }

  const noteNames = uniqueFileNames(notes.map((note) => note.title));
  const noteIndex = new Map(
    notes.map((note, index) => [note.id, { name: noteNames[index] ?? note.title, title: note.title }]),
  );
  const names: Names = { note: noteIndex, map: mapIndex, image: imageIndex };

  for (const note of notes) {
    const fileName = noteIndex.get(note.id)?.name ?? note.title;
    const body = exportBody(note.body, names).trim();
    const text = noteFrontmatter(note, fileName, names) + (body === '' ? '' : `\n${body}\n`);
    files.push({ path: `${TEMPLATE_PLURALS[note.template]}/${fileName}.md`, data: text });
  }
  return files;
}
