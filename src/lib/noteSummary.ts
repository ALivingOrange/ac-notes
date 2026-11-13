// Short, plain-text descriptions of a note, for the command palette, hover
// previews, and anywhere else a note is shown without opening it.

import { noteTags } from './tags';
import { isLinkRef, TEMPLATES, type CampaignMap, type LinkRef, type Note } from '../db/schema';
import { DELETED_TEXT } from './format';
import { parseBody, type NamedNote } from './wikilinks';

/** One filled-in template field, as text. */
export interface FieldText {
  label: string;
  text: string;
}

/** The current title of a linked note or map, or undefined if it was deleted. */
export type TitleLookup = (ref: LinkRef) => string | undefined;

export function makeTitleLookup(
  notesById: ReadonlyMap<string, NamedNote>,
  mapsById: ReadonlyMap<string, CampaignMap>,
): TitleLookup {
  return (ref) => {
    const record = ref.kind === 'note' ? notesById.get(ref.id) : mapsById.get(ref.id);
    if (!record) return undefined;
    return record.title || 'Untitled';
  };
}

/**
 * The note's filled-in fields, in template order. Link fields show the linked
 * record's current title. Links to deleted records are left out.
 */
export function fieldTexts(note: Note, titleOf: TitleLookup): FieldText[] {
  const texts: FieldText[] = [];
  for (const field of TEMPLATES[note.template]) {
    const value = note.fields[field.key];
    if (field.type === 'text' && typeof value === 'string' && value.trim() !== '') {
      texts.push({ label: field.label, text: value.trim() });
    } else if (field.type === 'link' && isLinkRef(value)) {
      const title = titleOf(value);
      if (title !== undefined) texts.push({ label: field.label, text: title });
    }
  }
  const tags = noteTags(note);
  if (tags.length > 0) texts.push({ label: 'Tags', text: tags.map((tag) => `#${tag}`).join(' ') });
  return texts;
}

/** A stored body with every wikilink replaced by the text it shows. */
export function bodyToPlainText(storedBody: string, titleOf: TitleLookup): string {
  return parseBody(storedBody)
    .map((segment) => {
      if (segment.type === 'text') return segment.text;
      if (segment.display !== undefined) return segment.display;
      if (segment.type === 'titleLink') return segment.title;
      return titleOf(segment) ?? DELETED_TEXT[segment.kind];
    })
    .join('');
}

/**
 * The first non-empty line of the body, without markdown markers like `#`,
 * `-`, or `**`. An image shows its alt text, or nothing without one.
 */
export function firstBodyLine(storedBody: string, titleOf: TitleLookup): string {
  for (const line of bodyToPlainText(storedBody, titleOf).split('\n')) {
    const text = line
      .replace(/!\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
      .replace(/^\s*(#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)/, '')
      .replace(/[*_`~]+/g, '')
      .trim();
    if (text !== '') return text;
  }
  return '';
}

/**
 * One line describing the note: its filled-in fields ("Location: Waterdeep ·
 * Status: Alive"), or the first line of its body if no fields are filled in.
 */
export function noteSummary(note: Note, titleOf: TitleLookup): string {
  const fields = fieldTexts(note, titleOf);
  if (fields.length > 0) return fields.map((field) => `${field.label}: ${field.text}`).join(' · ');
  return firstBodyLine(note.body, titleOf);
}
