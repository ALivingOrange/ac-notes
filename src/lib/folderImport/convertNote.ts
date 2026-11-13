// Turning one vault note into a Note.

import { MAIN_IMAGE_FIELD_KEY, TEMPLATES, type FieldValue, type Note, type TemplateType } from '../../db/schema';
import { outsideCode } from './codeBlocks';
import { detectTemplate, type Detection } from './detectTemplate';
import { bodyFieldCandidates, cleanText, inlineTags, isEmptiedTableHeader, type FieldCandidate } from './fields';
import { withTags, normalizeTag } from '../tags';
import { linkConverter, linkTargets, type MapFinder, type NoteImageFinder } from './links';
import { ALIAS_KEYS, DISPLAY_KEYS, FIELD_NAMES, IMAGE_KEYS, normalizeKey, TAG_KEYS, TYPE_KEYS } from './names';
import type { VaultImportReport } from './types';
import { frontmatterValues, type Lookup, type VaultNote } from './vaultNotes';

/** Rewrites Obsidian callouts (`> [!note]- Title`) as a bold label, since the app has no callouts. */
function convertCallouts(text: string): string {
  return outsideCode(text, (prose) =>
    prose.replace(/^(\s*>\s*)\[!(\w+)\][+-]?[ \t]*(.*)$/gm, (_line, quote: string, kind: string, title: string) => {
      const label = kind.charAt(0).toUpperCase() + kind.slice(1).toLowerCase();
      return title.trim() === '' ? `${quote}**${label}**` : `${quote}**${label}:** ${title.trim()}`;
    }),
  );
}

/** A note's field candidates and template, worked out before any note is converted. */
export interface PreparedNote {
  note: VaultNote;
  candidates: FieldCandidate[];
  detection: Detection;
  /** Normalized, from frontmatter, `tags::` lines, and inline `#tags`. */
  tags: string[];
}

/** `a, b`, `#a #b`, or `[[a]], [[b]]` → ["a", "b"]. Commas split; words only where `#` marks each tag. */
function splitTags(value: string): string[] {
  return value
    .split(',')
    .flatMap((piece) => (/(?:^|\s)#/.test(piece) ? piece.trim().split(/\s+/) : [piece]))
    .map((piece) => normalizeTag(piece.replace(/^\[\[|\]\]$/g, '')));
}

/** Reads a note's fields and picks its template. The maps step needs the templates before notes are converted. */
export function prepareNote(note: VaultNote, chosenTemplate: TemplateType | undefined): PreparedNote {
  const candidates: FieldCandidate[] = [
    ...note.frontmatter.map((entry, frontmatterIndex) => ({
      key: normalizeKey(entry.key),
      values: entry.values,
      frontmatterIndex,
    })),
    ...bodyFieldCandidates(note.body.split('\n')),
  ];
  const tags = [
    ...frontmatterValues(note.frontmatter, TAG_KEYS),
    ...candidates.filter((c) => c.lineIndex !== undefined && TAG_KEYS.includes(c.key)).flatMap((c) => c.values),
  ]
    .flatMap(splitTags)
    .concat(inlineTags(note.body).map(normalizeTag))
    .filter((tag) => tag !== '');
  const detection: Detection = chosenTemplate
    ? { template: chosenTemplate, reason: 'chosen on import' }
    : detectTemplate(note, tags, candidates);
  return { note, candidates, detection, tags };
}

export function convertNote(
  { note, candidates, detection, tags }: PreparedNote,
  lookup: Lookup,
  campaignId: string,
  now: number,
  report: VaultImportReport,
  findMap: MapFinder,
  findNoteImage?: NoteImageFinder,
): Note {
  const links = linkConverter(lookup, note, report, findMap, findNoteImage);
  const lines = note.body.split('\n');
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
      const linkFor = field.linkKind === 'map' ? links.fieldMapLink : links.fieldLink;
      const link = candidate.values.map((value) => linkFor(value)).find((found) => found !== undefined);
      if (!link) continue;
      fields[field.key] = link.ref;
      used.add(candidate);
      // A line with more than the link on it stays in the body, so nothing is lost.
      if (link.whole && candidate.values.length === 1) consumed.add(candidate);
      break;
    }
  }
  // A property naming a picture is the note's main image.
  for (const candidate of candidates) {
    if (!IMAGE_KEYS.includes(candidate.key) || fields[MAIN_IMAGE_FIELD_KEY] !== undefined || !findNoteImage) continue;
    for (const value of candidate.values) {
      const imageId = findNoteImage(linkTargets(value)[0] ?? value.replace(/[*_]/g, '').trim(), note);
      if (imageId === undefined) continue;
      fields[MAIN_IMAGE_FIELD_KEY] = imageId;
      consumed.add(candidate);
      break;
    }
  }
  // Lines that name tags or aliases (`tags:: a, b`, `alias:: x`, `title:: X`) became tags and aliases.
  for (const candidate of candidates) {
    const isTitleLine = candidate.key === 'title' && (lines[candidate.lineIndex ?? 0] ?? '').includes('::');
    const isTagOrAlias = TAG_KEYS.includes(candidate.key) || ALIAS_KEYS.includes(candidate.key);
    if (candidate.lineIndex !== undefined && (isTagOrAlias || isTitleLine)) consumed.add(candidate);
  }
  const dateInName = /\d{4}-\d{2}-\d{2}/.exec(note.title);
  if (template === 'session' && fields.date === undefined && dateInName) fields.date = dateInName[0];
  // Without a map field, a location's region map is the first map its text links to or embeds.
  if (template === 'location' && fields.regionMap === undefined) {
    const mapId = linkTargets(note.body)
      .map((target) => findMap(target, note))
      .find((id) => id !== undefined);
    if (mapId !== undefined) fields.regionMap = { kind: 'map', id: mapId };
  }

  // Properties that weren't used are kept at the top of the body as `**Key:** value` lines.
  const typeUsed = detection.reason.startsWith('property') && !detection.reason.endsWith('isn’t a template');
  const keptProperties = note.frontmatter
    .filter((entry, index) => {
      const key = normalizeKey(entry.key);
      const candidate = candidates.find((c) => c.frontmatterIndex === index);
      return (
        entry.values.length > 0 &&
        !(candidate && consumed.has(candidate)) &&
        !ALIAS_KEYS.includes(key) &&
        !TAG_KEYS.includes(key) &&
        key !== 'title' &&
        !DISPLAY_KEYS.includes(key) &&
        !(typeUsed && TYPE_KEYS.includes(key))
      );
    })
    .map((entry) => `**${entry.key}:** ${entry.values.join(', ')}`);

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

  // Backups only hold whole milliseconds; file times can have fractions.
  const time = Math.floor(note.modifiedAt ?? now);
  return {
    id: note.id,
    campaignId,
    title: note.title,
    aliases: note.aliases,
    template,
    fields: withTags(fields, tags),
    body,
    createdAt: time,
    updatedAt: time,
  };
}
