// Short, plain-text descriptions of a note, for the command palette, hover
// previews, and anywhere else a note is shown without opening it.

import { isLinkRef, TEMPLATES, type CampaignMap, type LinkRef, type Note } from '../db/schema';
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
  return texts;
}

/** A stored body with every wikilink replaced by the text it shows. */
export function bodyToPlainText(storedBody: string, notesById: ReadonlyMap<string, NamedNote>): string {
  return parseBody(storedBody)
    .map((segment) => {
      if (segment.type === 'text') return segment.text;
      if (segment.display !== undefined) return segment.display;
      if (segment.type === 'titleLink') return segment.title;
      const note = notesById.get(segment.id);
      return note ? note.title || 'Untitled' : 'deleted note';
    })
    .join('');
}

/** The first non-empty line of the body, without markdown markers like `#`, `-`, or `**`. */
export function firstBodyLine(storedBody: string, notesById: ReadonlyMap<string, NamedNote>): string {
  for (const line of bodyToPlainText(storedBody, notesById).split('\n')) {
    const text = line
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
export function noteSummary(note: Note, titleOf: TitleLookup, notesById: ReadonlyMap<string, NamedNote>): string {
  const fields = fieldTexts(note, titleOf);
  if (fields.length > 0) return fields.map((field) => `${field.label}: ${field.text}`).join(' · ');
  return firstBodyLine(note.body, notesById);
}
