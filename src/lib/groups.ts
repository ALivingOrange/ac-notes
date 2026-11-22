// Grouped views for the sidebar ("Characters in Waterdeep"). Groups are computed
// from the notes' templates and link fields every time; they are never stored.

import {
  FACTION_FIELD_KEYS,
  isLinkRef,
  LOCATION_FIELD_KEYS,
  TEMPLATE_LABELS,
  TEMPLATE_TYPES,
  type Note,
  type TemplateType,
} from '../db/schema';
import { compareNames } from './compare';
import { DELETED_LABEL } from './format';
import { compareSessions } from './sessionNumber';

export type GroupBy = 'none' | 'template' | 'location' | 'faction';

export const GROUP_BY_OPTIONS: readonly GroupBy[] = ['none', 'template', 'location', 'faction'];

export const GROUP_BY_LABELS: Record<GroupBy, string> = {
  none: 'All notes',
  template: 'By template',
  location: 'By location',
  faction: 'By faction',
};

/** Which notes each view includes, shown under the switch. */
export const GROUP_BY_HINTS: Record<GroupBy, string> = {
  none: '',
  template: '',
  location: 'Current sort: location',
  faction: 'Current sort: faction',
};

/** Shown when a view has no notes to group. */
export const GROUP_BY_EMPTY: Record<GroupBy, string> = {
  none: 'No notes yet.',
  template: 'No notes yet.',
  location: 'Nothing here yet.',
  faction: 'Nothing here yet.',
};

export function isGroupBy(value: string): value is GroupBy {
  return GROUP_BY_OPTIONS.some((option) => option === value);
}

export interface NoteGroup {
  /** Stable key for React: the template, the linked note's id, or 'none'/'missing'. */
  key: string;
  heading: string;
  /** The location or faction the group is about, if it is a note that exists. */
  noteId?: string;
  /** True for the "linked note was deleted" group, which renders as broken. */
  broken?: boolean;
  /** Sorted the same way as the notes passed in. */
  notes: Note[];
}

function compareHeadings(a: NoteGroup, b: NoteGroup): number {
  return compareNames(a.heading, b.heading) || a.key.localeCompare(b.key);
}

/** The notes in their order, but with the sessions moved to the end, sorted by number. */
function sessionsLast(notes: readonly Note[]): Note[] {
  const sessions = notes.filter((note) => note.template === 'session').sort(compareSessions);
  return [...notes.filter((note) => note.template !== 'session'), ...sessions];
}

/** One group per template that has notes, in template-picker order. Sessions are sorted by number. */
function groupByTemplate(notes: readonly Note[]): NoteGroup[] {
  const groups = new Map<TemplateType, Note[]>(TEMPLATE_TYPES.map((template) => [template, []]));
  for (const note of notes) groups.get(note.template)?.push(note);
  groups.get('session')?.sort(compareSessions);
  return TEMPLATE_TYPES.flatMap((template) => {
    const members = groups.get(template) ?? [];
    return members.length > 0 ? [{ key: template, heading: TEMPLATE_LABELS[template], notes: members }] : [];
  });
}

/**
 * Groups notes by the note a link field points at. Only notes whose template
 * has that field are included. Groups come by heading (A–Z); after them come
 * notes whose linked note was deleted, then notes with the field left empty.
 */
function groupByField(
  notes: readonly Note[],
  notesById: ReadonlyMap<string, Note>,
  fieldKeys: Partial<Record<TemplateType, string>>,
  emptyHeading: string,
): NoteGroup[] {
  const byTarget = new Map<string, Note[]>();
  const missing: Note[] = [];
  const empty: Note[] = [];

  for (const note of notes) {
    const key = fieldKeys[note.template];
    if (key === undefined) continue;
    const value = note.fields[key];
    if (!isLinkRef(value) || value.kind !== 'note') {
      empty.push(note);
    } else if (!notesById.has(value.id)) {
      missing.push(note);
    } else {
      byTarget.set(value.id, [...(byTarget.get(value.id) ?? []), note]);
    }
  }

  const groups: NoteGroup[] = [...byTarget].map(([targetId, members]) => ({
    key: targetId,
    heading: notesById.get(targetId)?.title || 'Untitled',
    noteId: targetId,
    notes: members,
  }));
  groups.sort(compareHeadings);
  if (missing.length > 0) groups.push({ key: 'missing', heading: DELETED_LABEL.note, broken: true, notes: missing });
  if (empty.length > 0) groups.push({ key: 'none', heading: emptyHeading, notes: empty });
  return groups;
}

/**
 * The sidebar's notes, grouped. `notes` should already be sorted (by title);
 * each group keeps that order.
 * - none: every note, with the sessions last, by number.
 * - template: every note, under its template.
 * - location: characters, items, locations, and factions, under the note in their
 *   location field (see LOCATION_FIELD_KEYS).
 * - faction: characters, under their faction.
 */
export function groupNotes(
  notes: readonly Note[],
  notesById: ReadonlyMap<string, Note>,
  groupBy: GroupBy,
): NoteGroup[] {
  switch (groupBy) {
    case 'none':
      return [{ key: 'all', heading: 'Notes', notes: sessionsLast(notes) }];
    case 'template':
      return groupByTemplate(notes);
    case 'location':
      return groupByField(notes, notesById, LOCATION_FIELD_KEYS, 'No location');
    case 'faction':
      return groupByField(notes, notesById, FACTION_FIELD_KEYS, 'No faction');
  }
}
