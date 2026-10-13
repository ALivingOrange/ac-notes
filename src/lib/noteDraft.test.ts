import { describe, expect, it } from 'vitest';
import type { Note } from '../db/schema';
import { draftFromNote, draftToChanges, parseAliases, withField } from './noteDraft';
import { buildNameIndex } from './wikilinks';

describe('note drafts', () => {
  it('parses comma-separated aliases, dropping blanks and repeats', () => {
    expect(parseAliases(' Volo, The Writer,, volo , ')).toEqual(['Volo', 'The Writer']);
    expect(parseAliases('')).toEqual([]);
  });

  it('only stores fields that have a value', () => {
    const fields = withField({ status: 'Alive' }, 'location', { kind: 'note', id: 'city' });
    expect(fields).toEqual({ status: 'Alive', location: { kind: 'note', id: 'city' } });
    expect(withField(fields, 'status', '')).toEqual({ location: { kind: 'note', id: 'city' } });
    expect(withField(fields, 'location', undefined)).toEqual({ status: 'Alive' });
  });

  it('turns a note into editor text and back into the same stored note', () => {
    const city: Note = {
      id: 'city',
      campaignId: 'c',
      title: 'Waterdeep',
      aliases: ['City of Splendors'],
      template: 'location',
      fields: {},
      body: 'See [[id:city|this city]] and [[Unknown]].',
      createdAt: 1,
      updatedAt: 1,
    };
    const index = buildNameIndex([city]);
    const draft = draftFromNote(city, new Map([[city.id, city]]), index);

    expect(draft).toEqual({
      title: 'Waterdeep',
      aliasesText: 'City of Splendors',
      template: 'location',
      fields: {},
      bodyText: 'See [[Waterdeep|this city]] and [[Unknown]].',
    });
    expect(draftToChanges({ ...draft, title: '  Waterdeep ' }, index)).toEqual({
      title: 'Waterdeep',
      aliases: ['City of Splendors'],
      template: 'location',
      fields: {},
      body: city.body,
    });
  });
});
