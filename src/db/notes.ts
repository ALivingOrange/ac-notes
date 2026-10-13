// Note repository.

import { deleteLinksForSource } from './linkIndex';
import { db, newId, type FieldValue, type Note, type TemplateType } from './schema';

export interface NewNote {
  campaignId: string;
  title: string;
  template: TemplateType;
  aliases?: string[];
  fields?: Record<string, FieldValue>;
  body?: string;
}

/** The parts of a note a user can edit. */
export type NoteChanges = Partial<Pick<Note, 'title' | 'aliases' | 'template' | 'fields' | 'body'>>;

export async function createNote(input: NewNote): Promise<Note> {
  const now = Date.now();
  const note: Note = {
    id: newId(),
    campaignId: input.campaignId,
    title: input.title,
    aliases: input.aliases ?? [],
    template: input.template,
    fields: input.fields ?? {},
    body: input.body ?? '',
    createdAt: now,
    updatedAt: now,
  };
  await db.notes.add(note);
  return note;
}

export function getNote(id: string): Promise<Note | undefined> {
  return db.notes.get(id);
}

/** All notes in a campaign, sorted by title (case-insensitive). */
export async function listNotes(campaignId: string): Promise<Note[]> {
  const notes = await db.notes.where('campaignId').equals(campaignId).toArray();
  return notes.sort(
    (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id),
  );
}

export async function updateNote(id: string, changes: NoteChanges): Promise<Note> {
  return db.transaction('rw', db.notes, async () => {
    const existing = await db.notes.get(id);
    if (!existing) throw new Error(`Note not found: ${id}`);
    const updated: Note = { ...existing, ...changes, updatedAt: Date.now() };
    await db.notes.put(updated);
    return updated;
  });
}

/**
 * Deletes the note and the links it made. Links from other notes and pins to
 * this note are kept, so they show up as broken instead of disappearing.
 */
export async function deleteNote(id: string): Promise<void> {
  await db.transaction('rw', db.notes, db.linkIndex, async () => {
    await db.notes.delete(id);
    await deleteLinksForSource('note', id);
  });
}
