// The deterministic automation rules from CLAUDE.md. Each rule fills in part
// of a new note from where and when it was created. The same inputs always
// give the same note; nothing is guessed.
//
// 1. A note created from a map pin: its location field (LOCATION_FIELD_KEYS)
//    defaults to the map's location, which is the location note whose
//    "Region map" is that map.
// 2. A note created while a session is active: its body ends with
//    "Introduced during [[the session]].", so the session gets a backlink.
// 3. A location that had no Region map gets one: if the location is pinned
//    on other maps, the editor asks whether those pins should point at the
//    new map instead (newRegionMapId says when). Nothing changes unless the
//    user says yes.
// 4. Leaving a note with nothing in it deletes it, unless something refers
//    to it (see isEmptyNote and deleteNoteIfEmpty in src/db/notes.ts).
// 5. A map created during a session is logged in the session note
//    ("- [[Map]] created"), and marking a note or map as relevant adds
//    "- [[Title]] deemed relevant" to it (see src/lib/sessionLog.ts).
// 6. Start session fills the new session's date field with today's local
//    date (sessionDateText).

import {
  isLinkRef,
  LOCATION_FIELD_KEYS,
  SESSION_NUMBER_FIELD_KEY,
  type Campaign,
  type FieldValue,
  type Note,
  type TemplateType,
} from '../db/schema';
import { compareByTitle } from './compare';
import { nextSessionNumber } from './sessionNumber';
import { parseBody } from './wikilinks';

/**
 * The location note whose "Region map" field points at the map. If several
 * do, the first by title (then id) wins, so the answer doesn't depend on
 * storage order.
 */
export function locationOfMap(mapId: string, notes: readonly Note[]): Note | undefined {
  return notes
    .filter((note) => {
      const regionMap = note.fields.regionMap;
      return note.template === 'location' && isLinkRef(regionMap) && regionMap.kind === 'map' && regionMap.id === mapId;
    })
    .sort(compareByTitle)[0];
}

/**
 * The note named in the note's location field (LOCATION_FIELD_KEYS): a character's
 * or item's location, a location's parent location, a faction's headquarters.
 * Undefined if the template has no location field or it isn't filled in.
 */
export function locationIdOfNote(note: Note): string | undefined {
  const key = LOCATION_FIELD_KEYS[note.template];
  const value = key === undefined ? undefined : note.fields[key];
  return isLinkRef(value) && value.kind === 'note' ? value.id : undefined;
}

/**
 * The fields a note starts with when it is created from a pin: the template's
 * location field set to `locationId`. Templates without a location field, or
 * maps without a location, start with no fields.
 */
export function fieldsForPinnedNote(
  template: TemplateType,
  locationId: string | undefined,
): Record<string, FieldValue> {
  const key = LOCATION_FIELD_KEYS[template];
  if (key === undefined || locationId === undefined) return {};
  return { [key]: { kind: 'note', id: locationId } };
}

/**
 * Rule 3: the new map's id when a location's Region map is set and it had
 * none before (or only one that was deleted); otherwise undefined. `previous`
 * and `next` are the field's values before and after the edit.
 */
export function newRegionMapId(
  template: TemplateType,
  fieldKey: string,
  previous: FieldValue | undefined,
  next: FieldValue | undefined,
  mapExists: (mapId: string) => boolean,
): string | undefined {
  if (template !== 'location' || fieldKey !== 'regionMap') return undefined;
  const hadMap = isLinkRef(previous) && mapExists(previous.id);
  return !hadMap && isLinkRef(next) && next.kind === 'map' ? next.id : undefined;
}

/** Whether a note can be the active session: it exists and uses the session template. */
export function isSessionNote(note: Note | undefined): note is Note {
  return note?.template === 'session';
}

/**
 * The campaign's active session note. Undefined if none is set, or if that
 * note was deleted or no longer uses the session template.
 */
export function activeSession(campaign: Campaign, notesById: ReadonlyMap<string, Note>): Note | undefined {
  if (campaign.activeSessionId === undefined) return undefined;
  const note = notesById.get(campaign.activeSessionId);
  return isSessionNote(note) ? note : undefined;
}

/** The title the sidebar's Start button suggests: "Session <n>", with n from `nextSessionNumber`. */
export function nextSessionTitle(notes: readonly Note[]): string {
  return `Session ${nextSessionNumber(notes)}`;
}

/** A day as the session date field shows it: the local date as YYYY-MM-DD. */
export function sessionDateText(day: Date): string {
  const month = String(day.getMonth() + 1).padStart(2, '0');
  const date = String(day.getDate()).padStart(2, '0');
  return `${day.getFullYear()}-${month}-${date}`;
}

/** The line a note created during a session ends with (stored format). */
export function sessionIntroLine(sessionId: string): string {
  return `Introduced during [[id:${sessionId}]].`;
}

/** Adds the session line to the end of a new note's body. */
export function withSessionIntro(body: string, sessionId: string): string {
  const line = sessionIntroLine(sessionId);
  return body.trim() === '' ? line : `${body.trimEnd()}\n\n${line}`;
}

/** True if the body is empty or holds nothing but the session line, i.e. the user hasn't written anything yet. */
export function isUnwrittenBody(body: string): boolean {
  const trimmed = body.trim();
  if (trimmed === '') return true;
  const link = parseBody(trimmed).find((segment) => segment.type === 'idLink');
  if (link === undefined) return false;
  // Notes created before the wording changed end with "Introduced in".
  return trimmed === sessionIntroLine(link.id) || trimmed === `Introduced in [[id:${link.id}]].`;
}

/** True if the user has put nothing in the note: no title, aliases, or field values, and an unwritten body. The template doesn't count. */
export function isEmptyNote(note: Note): boolean {
  return (
    note.title.trim() === '' &&
    note.aliases.length === 0 &&
    // An auto-assigned session number isn't something the user wrote.
    Object.entries(note.fields).every(([key, value]) => value === '' || key === SESSION_NUMBER_FIELD_KEY) &&
    isUnwrittenBody(note.body)
  );
}
