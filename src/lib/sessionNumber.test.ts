import { describe, expect, it } from 'vitest';
import type { Note } from '../db/schema';
import {
  compareSessions,
  nextSessionNumber,
  sessionNumberOf,
  sessionNumberSuffix,
  titleShowsNumber,
} from './sessionNumber';

function note(overrides: Partial<Note>): Note {
  return {
    id: 'n',
    campaignId: 'c',
    title: '',
    aliases: [],
    template: 'session',
    fields: {},
    body: '',
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

describe('sessionNumberOf', () => {
  it('reads the stored field, then an old "Session <n>" title', () => {
    expect(sessionNumberOf(note({ title: 'The Heist', fields: { sessionNumber: ' 7 ' } }))).toBe(7);
    expect(sessionNumberOf(note({ title: 'Session 3' }))).toBe(3);
    expect(sessionNumberOf(note({ title: 'Session 3', fields: { sessionNumber: '5' } }))).toBe(5);
    expect(sessionNumberOf(note({ title: 'Session 3', fields: { sessionNumber: 'x' } }))).toBe(3);
    expect(sessionNumberOf(note({ title: 'The Heist', fields: { sessionNumber: '' } }))).toBeUndefined();
    expect(sessionNumberOf(note({ title: 'Session 3', template: 'npc' }))).toBeUndefined();
  });
});

describe('nextSessionNumber', () => {
  it('is one past the highest, or the count if none is numbered', () => {
    expect(nextSessionNumber([])).toBe(0);
    expect(nextSessionNumber([note({ title: 'A' }), note({ title: 'B' })])).toBe(2);
    expect(nextSessionNumber([note({ title: 'A', fields: { sessionNumber: '4' } }), note({ title: 'B' })])).toBe(5);
    expect(nextSessionNumber([note({ title: 'Session 9', template: 'npc' })])).toBe(0);
  });

  it('skips the excluded note', () => {
    const notes = [
      note({ id: 'a', fields: { sessionNumber: '0' } }),
      note({ id: 'b', fields: { sessionNumber: '1' } }),
    ];
    expect(nextSessionNumber(notes, 'b')).toBe(1);
  });
});

describe('titleShowsNumber', () => {
  it('finds a standalone number only', () => {
    for (const title of ['Session 4: Blades of the Coast Mark', '4th Session', 'Session 04']) {
      expect(titleShowsNumber(title, 4)).toBe(true);
    }
    for (const title of ['Session 14', 'Session 40', 'The Heist']) {
      expect(titleShowsNumber(title, 4)).toBe(false);
    }
    expect(titleShowsNumber('Session 0', 0)).toBe(true);
  });
});

describe('sessionNumberSuffix', () => {
  it('is "(n)" only when the title does not show the number', () => {
    expect(sessionNumberSuffix(note({ title: 'The Heist', fields: { sessionNumber: '4' } }))).toBe('(4)');
    expect(sessionNumberSuffix(note({ title: 'Session 4', fields: { sessionNumber: '4' } }))).toBeUndefined();
    expect(sessionNumberSuffix(note({ title: 'The Heist' }))).toBeUndefined();
    expect(
      sessionNumberSuffix(note({ title: 'The Heist', template: 'npc', fields: { sessionNumber: '4' } })),
    ).toBeUndefined();
  });
});

describe('compareSessions', () => {
  it('orders by number, then sessions without one by title', () => {
    const sessions = [
      note({ id: 'a', title: 'Session 10' }),
      note({ id: 'b', title: 'Zebra', fields: { sessionNumber: '2' } }),
      note({ id: 'c', title: 'Session 9' }),
      note({ id: 'd', title: 'Untitled bit' }),
      note({ id: 'e', title: 'Another bit' }),
    ];
    expect([...sessions].sort(compareSessions).map((n) => n.id)).toEqual(['b', 'c', 'a', 'e', 'd']);
  });
});
