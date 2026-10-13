// The editor works on a draft: the note as the user is typing it. Autosave
// turns the draft back into note changes.

import type { NoteChanges } from '../db/notes';
import type { FieldValue, Note, TemplateType } from '../db/schema';
import { toEditor, toStorage, type NamedMap, type NamedNote, type NameIndex } from './wikilinks';

export interface NoteDraft {
  title: string;
  /** Aliases as typed, comma-separated. Kept raw so typing a comma isn't undone. */
  aliasesText: string;
  template: TemplateType;
  fields: Record<string, FieldValue>;
  /** Body in editor format (`[[Title]]`). */
  bodyText: string;
}

/** "Volo, the Writer, volo" → ["Volo", "the Writer"]. Empty entries and repeats are dropped. */
export function parseAliases(text: string): string[] {
  const aliases: string[] = [];
  const seen = new Set<string>();
  for (const part of text.split(',')) {
    const alias = part.trim();
    const key = alias.toLowerCase();
    if (alias !== '' && !seen.has(key)) {
      seen.add(key);
      aliases.push(alias);
    }
  }
  return aliases;
}

export function draftFromNote(
  note: Note,
  notesById: ReadonlyMap<string, NamedNote>,
  index: NameIndex,
  mapsById: ReadonlyMap<string, NamedMap> = new Map(),
): NoteDraft {
  return {
    title: note.title,
    aliasesText: note.aliases.join(', '),
    template: note.template,
    fields: note.fields,
    bodyText: toEditor(note.body, notesById, index, mapsById),
  };
}

export function draftToChanges(draft: NoteDraft, index: NameIndex): NoteChanges {
  return {
    title: draft.title.trim(),
    aliases: parseAliases(draft.aliasesText),
    template: draft.template,
    fields: draft.fields,
    body: toStorage(draft.bodyText, index),
  };
}

/** Sets a field, or removes it when the value is empty (only filled fields are stored). */
export function withField(
  fields: Record<string, FieldValue>,
  key: string,
  value: FieldValue | undefined,
): Record<string, FieldValue> {
  const next = { ...fields };
  if (value === undefined || value === '') delete next[key];
  else next[key] = value;
  return next;
}
