import { describe, expect, it } from 'vitest';
import type { Campaign, Note } from '../db/schema';
import {
  activeSession,
  fieldsForPinnedNote,
  isEmptyNote,
  isUnwrittenBody,
  locationIdOfNote,
  locationOfMap,
  newRegionMapId,
  nextSessionTitle,
  sessionDateText,
  sessionIntroLine,
  withSessionIntro,
} from './automation';

function note(overrides: Partial<Note>): Note {
  return {
    id: 'n',
    campaignId: 'c',
    title: '',
    aliases: [],
    template: 'blank',
    fields: {},
    body: '',
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

describe('automation rules', () => {
  it("finds a map's location by its Region map field, first by title when several match", () => {
    const onMap = { regionMap: { kind: 'map' as const, id: 'city-map' } };
    const notes = [
      note({ id: 'z', title: 'Waterdeep', template: 'location', fields: onMap }),
      note({ id: 'a', title: 'waterdeep', template: 'location', fields: onMap }),
      note({ id: 'b', title: 'Dock Ward', template: 'location', fields: { regionMap: { kind: 'map', id: 'other' } } }),
      // Only location notes count, even if another note has a field with the same key.
      note({ id: 'c', title: 'A blank note', template: 'blank', fields: onMap }),
    ];
    expect(locationOfMap('city-map', notes)?.id).toBe('a');
    expect(locationOfMap('city-map', [...notes].reverse())?.id).toBe('a');
    expect(locationOfMap('nowhere', notes)).toBeUndefined();
  });

  it("reads a note's location from its template's location field", () => {
    const at = (id: string) => ({ kind: 'note' as const, id });
    expect(locationIdOfNote(note({ template: 'npc', fields: { location: at('city') } }))).toBe('city');
    expect(locationIdOfNote(note({ template: 'location', fields: { parentLocation: at('region') } }))).toBe('region');
    expect(locationIdOfNote(note({ template: 'faction', fields: { headquarters: at('hall') } }))).toBe('hall');
    // No location field filled in, or a template without one.
    expect(locationIdOfNote(note({ template: 'npc', fields: { faction: at('guild') } }))).toBeUndefined();
    expect(locationIdOfNote(note({ template: 'blank', fields: { location: at('city') } }))).toBeUndefined();
  });

  it("fills in each template's location field for notes created from a pin", () => {
    const at = { kind: 'note', id: 'waterdeep' };
    expect(fieldsForPinnedNote('npc', 'waterdeep')).toEqual({ location: at });
    expect(fieldsForPinnedNote('item', 'waterdeep')).toEqual({ location: at });
    expect(fieldsForPinnedNote('location', 'waterdeep')).toEqual({ parentLocation: at });
    expect(fieldsForPinnedNote('faction', 'waterdeep')).toEqual({ headquarters: at });
    expect(fieldsForPinnedNote('session', 'waterdeep')).toEqual({});
    expect(fieldsForPinnedNote('blank', 'waterdeep')).toEqual({});
    expect(fieldsForPinnedNote('npc', undefined)).toEqual({});
  });

  it('only treats a session note that still exists as the active session', () => {
    const session = note({ id: 's', template: 'session' });
    const notesById = new Map([[session.id, session]]);
    const campaign: Campaign = { id: 'c', name: 'C', favoriteNoteIds: [], recentNoteIds: [] };

    expect(activeSession(campaign, notesById)).toBeUndefined();
    expect(activeSession({ ...campaign, activeSessionId: 's' }, notesById)).toBe(session);
    expect(activeSession({ ...campaign, activeSessionId: 'deleted' }, notesById)).toBeUndefined();
    const retemplated = new Map([[session.id, { ...session, template: 'blank' as const }]]);
    expect(activeSession({ ...campaign, activeSessionId: 's' }, retemplated)).toBeUndefined();
  });

  it('adds the session line after any body text, and recognizes a body with nothing else in it', () => {
    expect(withSessionIntro('', 's')).toBe('Introduced during [[id:s]].');
    expect(withSessionIntro('Runs the inn.\n', 's')).toBe('Runs the inn.\n\nIntroduced during [[id:s]].');

    expect(isUnwrittenBody('')).toBe(true);
    expect(isUnwrittenBody(sessionIntroLine('s'))).toBe(true);
    expect(isUnwrittenBody(withSessionIntro('Runs the inn.', 's'))).toBe(false);
    expect(isUnwrittenBody('Introduced in [[map:s]].')).toBe(false);
    expect(isUnwrittenBody('Introduced in [[id:s|the first session]].')).toBe(false);
  });

  it('does not count an auto-assigned session number as content', () => {
    expect(isEmptyNote(note({ template: 'session', fields: { sessionNumber: '3' } }))).toBe(true);
    expect(isEmptyNote(note({ template: 'session', fields: { sessionNumber: '3', date: 'May' } }))).toBe(false);
  });

  it('counts a note as empty only if nothing has been put in it', () => {
    expect(isEmptyNote(note({}))).toBe(true);
    expect(isEmptyNote(note({ template: 'npc' }))).toBe(true);
    expect(isEmptyNote(note({ title: '  ', fields: { status: '' }, body: sessionIntroLine('s') }))).toBe(true);

    expect(isEmptyNote(note({ title: 'Volo' }))).toBe(false);
    expect(isEmptyNote(note({ aliases: ['Volo'] }))).toBe(false);
    expect(isEmptyNote(note({ fields: { status: 'Alive' } }))).toBe(false);
    expect(isEmptyNote(note({ fields: { location: { kind: 'note', id: 'x' } } }))).toBe(false);
    expect(isEmptyNote(note({ body: 'Runs the inn.' }))).toBe(false);
    expect(isEmptyNote(note({ fields: { mainImage: '0f8fad5b-d9cb-469f-a165-70867728950e' } }))).toBe(false);
  });

  it('offers to retarget pins only when a location gets its first Region map', () => {
    const city = { kind: 'map' as const, id: 'city-map' };
    const town = { kind: 'map' as const, id: 'town-map' };
    const exists = (id: string) => id !== 'deleted-map';

    expect(newRegionMapId('location', 'regionMap', undefined, city, exists)).toBe('city-map');
    // A deleted map doesn't count as having one.
    expect(newRegionMapId('location', 'regionMap', { kind: 'map', id: 'deleted-map' }, city, exists)).toBe('city-map');
    // Changing from one map to another, or clearing it, asks nothing.
    expect(newRegionMapId('location', 'regionMap', town, city, exists)).toBeUndefined();
    expect(newRegionMapId('location', 'regionMap', city, undefined, exists)).toBeUndefined();
    // Only a location's Region map.
    expect(newRegionMapId('npc', 'regionMap', undefined, city, exists)).toBeUndefined();
    expect(newRegionMapId('location', 'parentLocation', undefined, { kind: 'note', id: 'n' }, exists)).toBeUndefined();
  });
});

describe('sessionDateText', () => {
  it('gives the local date as YYYY-MM-DD, zero-padded', () => {
    expect(sessionDateText(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(sessionDateText(new Date(2026, 10, 28, 0, 0))).toBe('2026-11-28');
  });
});

describe('nextSessionTitle', () => {
  it('starts at Session 0', () => {
    expect(nextSessionTitle([])).toBe('Session 0');
    expect(nextSessionTitle([note({ title: 'Session 9', template: 'npc' })])).toBe('Session 0');
  });

  it('goes one past the highest numbered session', () => {
    const notes = [
      note({ id: 'a', title: 'Session 2', template: 'session' }),
      note({ id: 'b', title: ' session 7 ', template: 'session' }),
      note({ id: 'c', title: 'The heist', template: 'session' }),
    ];
    expect(nextSessionTitle(notes)).toBe('Session 8');
  });

  it('counts session notes when none is numbered', () => {
    const notes = [
      note({ id: 'a', title: 'The heist', template: 'session' }),
      note({ id: 'b', title: 'Session 3: the docks', template: 'session' }),
    ];
    expect(nextSessionTitle(notes)).toBe('Session 2');
  });

  it('follows on from Session 0', () => {
    expect(nextSessionTitle([note({ title: 'Session 0', template: 'session' })])).toBe('Session 1');
  });
});
