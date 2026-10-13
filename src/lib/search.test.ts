import { describe, expect, it } from 'vitest';
import { hasExactName, searchByName, searchWithFields, type FieldSearchable, type Searchable } from './search';

const items: Searchable[] = [
  { id: '1', title: 'Volothamp Geddarm', aliases: ['Volo'] },
  { id: '2', title: 'Volo’s Guide', aliases: [] },
  { id: '3', title: 'Waterdeep', aliases: ['City of Splendors'] },
  { id: '4', title: 'Volo', aliases: [] },
  { id: '5', title: 'Lady Silverhand', aliases: [] },
];

const titles = (query: string) => searchByName(items, query).map((result) => result.item.title);

describe('searchByName', () => {
  it('puts exact matches first, and a title before an alias with the same text', () => {
    expect(titles('volo')).toEqual(['Volo', 'Volothamp Geddarm', 'Volo’s Guide']);
    const [, aliasMatch] = searchByName(items, 'volo');
    expect(aliasMatch).toMatchObject({ matchedName: 'Volo', matchedBy: 'alias' });
  });

  it('matches aliases case-insensitively and reports which name matched', () => {
    expect(searchByName(items, 'city of')).toEqual([
      { item: items[2], matchedName: 'City of Splendors', matchedBy: 'alias', score: 800 },
    ]);
  });

  it('ranks prefix, word-start, substring, then scattered-letter matches', () => {
    expect(titles('silver')).toEqual(['Lady Silverhand']);
    expect(titles('wtrdp')).toEqual(['Waterdeep']);
    expect(titles('splendor')).toEqual(['Waterdeep']);
    expect(titles('zzz')).toEqual([]);
  });

  it('lists everything by title for an empty query, up to the limit', () => {
    expect(searchByName(items, '  ', 3).map((result) => result.item.title)).toEqual([
      'Lady Silverhand',
      'Volo',
      'Volo’s Guide',
    ]);
  });

  it('detects exact names for the "create" option', () => {
    expect(hasExactName(items, ' VOLO ')).toBe(true);
    expect(hasExactName(items, 'city of splendors')).toBe(true);
    expect(hasExactName(items, 'Volo the Bold')).toBe(false);
  });
});

describe('searchWithFields', () => {
  const notes: FieldSearchable[] = [
    { id: 'a', title: 'Waterdeep', aliases: ['City of Splendors'], fields: [] },
    { id: 'b', title: 'Durnan', aliases: [], fields: [{ label: 'Location', text: 'Waterdeep' }] },
    { id: 'c', title: 'Waterdeep Guard', aliases: [], fields: [] },
    { id: 'd', title: 'Volo', aliases: ['Waterdeep Writer'], fields: [{ label: 'Location', text: 'Waterdeep' }] },
    { id: 'e', title: 'Laeral', aliases: [], fields: [{ label: 'Status', text: 'Open Lord of Waterdeep' }] },
    { id: 'f', title: 'Waterdeep Harbor', aliases: [], fields: [] },
  ];
  const ids = (query: string) => searchWithFields(notes, query).map((result) => result.item.id);

  it('puts exact title and alias matches first, then other name matches, then field matches', () => {
    // Exact title, then prefix titles, then the prefix alias, then fields (exact before substring).
    expect(ids('waterdeep')).toEqual(['a', 'c', 'f', 'd', 'b', 'e']);
    expect(ids('city of splendors')).toEqual(['a']);
  });

  it('reports which field matched, and never ranks a field above any name match', () => {
    const results = searchWithFields(notes, 'open lord');
    expect(results).toEqual([
      { item: notes[4], matchedName: 'Open Lord of Waterdeep', matchedBy: 'field', matchedField: 'Status', score: 800 },
    ]);
    // "Durnan" has a scattered-letter title match (score 200); still beats any field.
    const withExactField = searchWithFields(
      [...notes, { id: 'g', title: 'Thing', aliases: [], fields: [{ label: 'Status', text: 'drn' }] }],
      'drn',
    );
    expect(withExactField.map((result) => result.item.id)).toEqual(['b', 'g']);
  });

  it('ignores scattered-letter matches in field values, and returns nothing for an empty query', () => {
    // Durnan's and Laeral's fields contain these letters in order, but don't match.
    expect(ids('wtrdp')).toEqual(['a', 'c', 'f', 'd']);
    expect(ids('   ')).toEqual([]);
  });

  it('is deterministic: input order does not change the result', () => {
    const reversed = [...notes].reverse();
    expect(searchWithFields(reversed, 'waterdeep').map((r) => r.item.id)).toEqual(ids('waterdeep'));
  });
});
