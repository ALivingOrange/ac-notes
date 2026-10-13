import { describe, expect, it } from 'vitest';
import { hasExactName, searchByName, type Searchable } from './search';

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
