// Note repository. Every write also refreshes the note's rows in the
// LinkIndex, in the same transaction, so the index can't fall out of date.
// Every new note goes through the automation rules in src/lib/automation.ts.

import {
  fieldsForPinnedNote,
  isEmptyNote,
  isSessionNote,
  locationOfMap,
  sessionDateText,
  withSessionIntro,
} from '../lib/automation';
import { compareByTitle } from '../lib/compare';
import { nextSessionNumber } from '../lib/sessionNumber';
import { appendLogLine, hasLogLine, relevantLine, removeLogLine } from '../lib/sessionLog';
import { buildNameIndex, resolveName, toStorage } from '../lib/wikilinks';
import { forgetNote, setActiveSession } from './campaigns';
import { db } from './database';
import { countLinkingRecords, deleteLinksForSource, linksFromNote, setLinksForSource } from './linkIndex';
import {
  newId,
  SESSION_DATE_FIELD_KEY,
  SESSION_NUMBER_FIELD_KEY,
  type FieldValue,
  type LinkRef,
  type Note,
  type TemplateType,
} from './schema';

export interface NewNote {
  campaignId: string;
  title: string;
  template: TemplateType;
  aliases?: string[];
  fields?: Record<string, FieldValue>;
  body?: string;
  /** Set when the note is created from a pin on this map, so it can start out located there. */
  pinnedOnMapId?: string;
}

/** The parts of a note a user can edit. */
export type NoteChanges = Partial<Pick<Note, 'title' | 'aliases' | 'template' | 'fields' | 'body'>>;

function buildNote(input: NewNote): Note {
  const now = Date.now();
  return {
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
}

/**
 * Applies the automation rules to a note that is about to be created: a note
 * made from a pin starts out at the map's location, and a note made during a
 * session links to that session. Fields passed in by the caller win over the
 * defaults. Must run inside a transaction over campaigns and notes.
 */
async function applyCreationRules(note: Note, pinnedOnMapId: string | undefined): Promise<Note> {
  let { fields, body } = note;

  if (pinnedOnMapId !== undefined) {
    const locations = await db.notes.where('[campaignId+template]').equals([note.campaignId, 'location']).toArray();
    const location = locationOfMap(pinnedOnMapId, locations);
    fields = { ...fieldsForPinnedNote(note.template, location?.id), ...fields };
  }

  if (note.template === 'session' && (fields[SESSION_NUMBER_FIELD_KEY] ?? '') === '') {
    const sessions = await db.notes.where('[campaignId+template]').equals([note.campaignId, 'session']).toArray();
    fields = { ...fields, [SESSION_NUMBER_FIELD_KEY]: String(nextSessionNumber(sessions)) };
  }

  const campaign = await db.campaigns.get(note.campaignId);
  const session = campaign?.activeSessionId === undefined ? undefined : await db.notes.get(campaign.activeSessionId);
  if (isSessionNote(session)) {
    body = withSessionIntro(body, session.id);
  }

  return { ...note, fields, body };
}

/** Writes a note and its links. Must run inside a transaction over notes and linkIndex. */
async function writeNote(note: Note): Promise<void> {
  await db.notes.put(note);
  await setLinksForSource('note', note.id, linksFromNote(note));
}

export async function createNote(input: NewNote): Promise<Note> {
  return db.transaction('rw', db.campaigns, db.notes, db.linkIndex, async () => {
    const note = await applyCreationRules(buildNote(input), input.pinnedOnMapId);
    await writeNote(note);
    return note;
  });
}

/** Creates a session note with this title, dated today, and makes it the active session, in one transaction. */
export async function startNewSession(campaignId: string, title: string): Promise<Note> {
  return db.transaction('rw', db.campaigns, db.notes, db.linkIndex, async () => {
    const note = await createNote({
      campaignId,
      title,
      template: 'session',
      fields: { [SESSION_DATE_FIELD_KEY]: sessionDateText(new Date()) },
    });
    await setActiveSession(campaignId, note.id);
    return note;
  });
}

/**
 * Rewrites the body of the campaign's active session note with `update`, if
 * there is one (undefined otherwise) and the body changes. Must run inside a
 * transaction over campaigns, notes, and linkIndex.
 */
export async function logToActiveSession(
  campaignId: string,
  update: (body: string) => string,
): Promise<Note | undefined> {
  const campaign = await db.campaigns.get(campaignId);
  const session = campaign?.activeSessionId === undefined ? undefined : await db.notes.get(campaign.activeSessionId);
  if (!isSessionNote(session)) return undefined;
  const body = update(session.body);
  if (body === session.body) return session;
  const updated: Note = { ...session, body, updatedAt: Date.now() };
  await writeNote(updated);
  return updated;
}

/** Marks a note or map as relevant (or not) in the active session's log. Throws if no session is running. */
export async function setSessionRelevant(campaignId: string, target: LinkRef, relevant: boolean): Promise<void> {
  await db.transaction('rw', db.campaigns, db.notes, db.linkIndex, async () => {
    const line = relevantLine(target);
    const session = await logToActiveSession(campaignId, (body) =>
      relevant ? (hasLogLine(body, line) ? body : appendLogLine(body, line)) : removeLogLine(body, line),
    );
    if (!session) throw new Error('No session is running.');
  });
}

/** Makes a map the note's Region map (a location's map field), keeping its other fields. */
export async function setRegionMap(noteId: string, mapId: string): Promise<Note> {
  return db.transaction('rw', db.notes, db.linkIndex, async () => {
    const note = await db.notes.get(noteId);
    if (!note) throw new Error('Note not found');
    const updated: Note = {
      ...note,
      fields: { ...note.fields, regionMap: { kind: 'map', id: mapId } },
      updatedAt: Date.now(),
    };
    await writeNote(updated);
    return updated;
  });
}

export function getNote(id: string): Promise<Note | undefined> {
  return db.notes.get(id);
}

/** All notes in a campaign, sorted by title (case-insensitive). */
export async function listNotes(campaignId: string): Promise<Note[]> {
  const notes = await db.notes.where('campaignId').equals(campaignId).toArray();
  return notes.sort(compareByTitle);
}

export async function updateNote(id: string, changes: NoteChanges): Promise<Note> {
  return db.transaction('rw', db.notes, db.linkIndex, async () => {
    const existing = await db.notes.get(id);
    if (!existing) throw new Error(`Note not found: ${id}`);
    const updated: Note = { ...existing, ...changes, updatedAt: Date.now() };
    await writeNote(updated);
    return updated;
  });
}

/**
 * Handles a click on a broken `[[name]]` link in `sourceNoteId`. Links to the
 * note or map with that title (or note with that alias) if one exists by now;
 * otherwise creates a `blank` stub note titled `name`. Then the source note's
 * unresolved links are converted to id links. Returns what the link now points to.
 */
export async function createStubForLink(sourceNoteId: string, name: string): Promise<LinkRef> {
  const title = name.trim();
  if (title === '') throw new Error('A stub note needs a title');

  return db.transaction('rw', db.campaigns, db.notes, db.maps, db.linkIndex, async () => {
    const source = await db.notes.get(sourceNoteId);
    if (!source) throw new Error(`Note not found: ${sourceNoteId}`);

    const campaignNotes = await db.notes.where('campaignId').equals(source.campaignId).toArray();
    const campaignMaps = await db.maps.where('campaignId').equals(source.campaignId).toArray();
    let target: LinkRef | undefined = resolveName(buildNameIndex(campaignNotes, campaignMaps), title);
    if (!target) {
      const stub = await applyCreationRules(
        buildNote({ campaignId: source.campaignId, title, template: 'blank' }),
        undefined,
      );
      await writeNote(stub);
      campaignNotes.push(stub);
      target = { kind: 'note', id: stub.id };
    }

    const body = toStorage(source.body, buildNameIndex(campaignNotes, campaignMaps));
    if (body !== source.body) {
      await writeNote({ ...source, body, updatedAt: Date.now() });
    }
    return { kind: target.kind, id: target.id };
  });
}

/** A deleted note and where it sat in its campaign's lists, so `restoreNote` can put it all back. */
export interface DeletedNote {
  note: Note;
  /** Its place in the campaign's favorites, if it was one. */
  favoriteIndex?: number;
  /** Its place in the recents, if it was in them. */
  recentIndex?: number;
  wasActiveSession: boolean;
}

/** `ids` with `id` put back at `index` (or the end), unless it is already there. */
function withIdAt(ids: string[], id: string, index: number | undefined): string[] {
  if (index === undefined || ids.includes(id)) return ids;
  return [...ids.slice(0, index), id, ...ids.slice(index)];
}

/**
 * Deletes the note and the links it made, and takes it out of the sidebar's
 * favorites and recents. Links from other notes and pins to this note are
 * kept, so they show up as broken instead of disappearing. Returns what
 * `restoreNote` needs to undo it (undefined if there was no such note).
 */
export async function deleteNote(id: string): Promise<DeletedNote | undefined> {
  return db.transaction('rw', db.notes, db.linkIndex, db.campaigns, async () => {
    const note = await db.notes.get(id);
    if (!note) return undefined;
    const campaign = await db.campaigns.get(note.campaignId);
    const favoriteIndex = campaign?.favoriteNoteIds.indexOf(id);
    const recentIndex = campaign?.recentNoteIds.indexOf(id);
    const deleted: DeletedNote = {
      note,
      wasActiveSession: campaign?.activeSessionId === id,
      ...(favoriteIndex !== undefined && favoriteIndex >= 0 ? { favoriteIndex } : {}),
      ...(recentIndex !== undefined && recentIndex >= 0 ? { recentIndex } : {}),
    };
    await db.notes.delete(id);
    await deleteLinksForSource('note', id);
    await forgetNote(note.campaignId, id);
    return deleted;
  });
}

/**
 * Undoes `deleteNote`: the note comes back with the same id and contents, its
 * links are rebuilt, and it returns to the favorites, recents, and active
 * session where those spots are still free. Fails if its campaign is gone.
 */
export async function restoreNote(deleted: DeletedNote): Promise<void> {
  const { note } = deleted;
  await db.transaction('rw', db.notes, db.linkIndex, db.campaigns, async () => {
    const campaign = await db.campaigns.get(note.campaignId);
    if (!campaign) throw new Error(`Campaign not found: ${note.campaignId}`);
    await db.notes.put(note);
    await setLinksForSource('note', note.id, linksFromNote(note));
    const restored = {
      ...campaign,
      favoriteNoteIds: withIdAt(campaign.favoriteNoteIds, note.id, deleted.favoriteIndex),
      recentNoteIds: withIdAt(campaign.recentNoteIds, note.id, deleted.recentIndex),
    };
    if (deleted.wasActiveSession && restored.activeSessionId === undefined) restored.activeSessionId = note.id;
    await db.campaigns.put(restored);
  });
}

/**
 * Deletes a note the user left without putting anything in it, so backing out
 * of New note leaves nothing behind. Keeps it if it is a favorite, the active
 * session, or the target of a link or pin: those would otherwise change without
 * the user asking. Returns whether the note was deleted.
 */
export async function deleteNoteIfEmpty(id: string): Promise<boolean> {
  return db.transaction('rw', db.notes, db.linkIndex, db.campaigns, async () => {
    const note = await db.notes.get(id);
    if (!note || !isEmptyNote(note)) return false;

    const campaign = await db.campaigns.get(note.campaignId);
    if (campaign?.favoriteNoteIds.includes(id) || campaign?.activeSessionId === id) return false;
    if ((await countLinkingRecords('note', id)) > 0) return false;

    await deleteNote(id);
    return true;
  });
}
