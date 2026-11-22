import { describe, expect, it } from 'vitest';
import type { Note } from '../db/schema';
import { groupNotes } from './groups';

function note(overrides: Partial<Note> & Pick<Note, 'id' | 'title'>): Note {
  return {
    campaignId: 'c',
    aliases: [],
    template: 'blank',
    fields: {},
    body: '',
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

const at = (id: string) => ({ kind: 'note' as const, id });

const waterdeep = note({ id: 'waterdeep', title: 'Waterdeep', template: 'location' });
const portal = note({
  id: 'portal',
  title: 'Yawning Portal',
  template: 'location',
  fields: { parentLocation: at('waterdeep') },
});
const harpers = note({
  id: 'harpers',
  title: 'Harpers',
  template: 'faction',
  fields: { headquarters: at('waterdeep') },
});
const durnan = note({ id: 'durnan', title: 'Durnan', template: 'npc', fields: { location: at('portal') } });
const volo = note({
  id: 'volo',
  title: 'Volo',
  template: 'npc',
  fields: { location: at('waterdeep'), faction: at('harpers') },
});
const ghost = note({
  id: 'ghost',
  title: 'Ghost',
  template: 'npc',
  fields: { location: at('deleted'), faction: at('deleted') },
});
const sword = note({ id: 'sword', title: 'Sword', template: 'item', fields: { location: at('portal') } });
const session = note({ id: 'session', title: 'Session 1', template: 'session' });
const stub = note({ id: 'stub', title: 'Stub', template: 'blank' });
const sundering = note({ id: 'sundering', title: 'Sundering', template: 'lore' });

/** Sorted by title, the way the sidebar gets them. */
const notes = [durnan, ghost, harpers, session, stub, sundering, sword, volo, waterdeep, portal];
const notesById = new Map(notes.map((n) => [n.id, n]));

function summarize(groupBy: Parameters<typeof groupNotes>[2]) {
  return groupNotes(notes, notesById, groupBy).map((group) => [group.heading, group.notes.map((n) => n.title)]);
}

describe('grouped views', () => {
  it('groups by template in template-picker order, skipping empty templates', () => {
    expect(summarize('template')).toEqual([
      ['Character', ['Durnan', 'Ghost', 'Volo']],
      ['Location', ['Waterdeep', 'Yawning Portal']],
      ['Faction', ['Harpers']],
      ['Item', ['Sword']],
      ['Session', ['Session 1']],
      ['Lore', ['Sundering']],
      ['Blank', ['Stub']],
    ]);
  });

  it("groups by each template's location field, with deleted and empty locations last", () => {
    expect(summarize('location')).toEqual([
      ['Waterdeep', ['Harpers', 'Volo', 'Yawning Portal']],
      ['Yawning Portal', ['Durnan', 'Sword']],
      ['Deleted note', ['Ghost']],
      ['No location', ['Waterdeep']],
    ]);
    const [first] = groupNotes(notes, notesById, 'location');
    expect(first?.noteId).toBe('waterdeep');
  });

  it('groups characters by faction', () => {
    expect(summarize('faction')).toEqual([
      ['Harpers', ['Volo']],
      ['Deleted note', ['Ghost']],
      ['No faction', ['Durnan']],
    ]);
  });

  it('gives the same groups whatever order the notes are stored in', () => {
    const shuffled = [...notes].reverse();
    const headings = (list: Note[]) => groupNotes(list, notesById, 'location').map((group) => group.heading);
    expect(headings(shuffled)).toEqual(headings(notes));
  });

  it('follows renames, because groups are computed from links by id', () => {
    const renamed = { ...waterdeep, title: 'Deepwater' };
    const renamedById = new Map(notesById).set('waterdeep', renamed);
    const headings = groupNotes(notes, renamedById, 'location').map((group) => group.heading);
    expect(headings).toEqual(['Deepwater', 'Yawning Portal', 'Deleted note', 'No location']);
  });
});

describe('sessions in the template view', () => {
  it('sorts sessions by number, not by title', () => {
    const s2 = note({ id: 's2', title: 'Session 2', template: 'session' });
    const s10 = note({ id: 's10', title: 'Session 10', template: 'session' });
    const heist = note({ id: 'heist', title: 'A Heist', template: 'session', fields: { sessionNumber: '5' } });
    const byTitle = [heist, s10, s2];
    const group = groupNotes(byTitle, new Map(), 'template').find((g) => g.key === 'session');
    expect(group?.notes.map((n) => n.id)).toEqual(['s2', 'heist', 's10']);
  });

  it('puts sessions last, by number, in the All notes view', () => {
    const s2 = note({ id: 's2', title: 'Session 2', template: 'session' });
    const s10 = note({ id: 's10', title: 'Session 10', template: 'session' });
    const zed = note({ id: 'zed', title: 'Zed', template: 'npc' });
    const amber = note({ id: 'amber', title: 'Amber', template: 'item' });
    const [all] = groupNotes([amber, s10, s2, zed], new Map(), 'none');
    expect(all?.notes.map((n) => n.id)).toEqual(['amber', 'zed', 's2', 's10']);
  });
});
