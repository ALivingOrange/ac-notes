import { describe, expect, it } from 'vitest';
import type { FieldText } from './noteSummary';
import { bodyToPlainText } from './noteSummary';
import {
  bodySnippet,
  EMPTY_SEARCH_TEXT,
  hasExactName,
  queryWords,
  scoreBody,
  searchByName,
  searchPalette,
  toSearchText,
  type PaletteSearchable,
  type Searchable,
} from './search';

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

function note(id: string, title: string, options: { aliases?: string[]; fields?: FieldText[]; body?: string } = {}) {
  return {
    kind: 'note' as const,
    id,
    title,
    aliases: options.aliases ?? [],
    fields: options.fields ?? [],
    body: options.body === undefined ? EMPTY_SEARCH_TEXT : toSearchText(options.body),
  } satisfies PaletteSearchable;
}

function map(id: string, title: string): PaletteSearchable {
  return { kind: 'map', id, title, aliases: [], fields: [], body: EMPTY_SEARCH_TEXT };
}

describe('searchPalette: names and fields', () => {
  const notes: PaletteSearchable[] = [
    note('a', 'Waterdeep', { aliases: ['City of Splendors'] }),
    note('b', 'Durnan', { fields: [{ label: 'Location', text: 'Waterdeep' }] }),
    note('c', 'Waterdeep Guard'),
    note('d', 'Volo', { aliases: ['Waterdeep Writer'], fields: [{ label: 'Location', text: 'Waterdeep' }] }),
    note('e', 'Laeral', { fields: [{ label: 'Status', text: 'Open Lord of Waterdeep' }] }),
    note('f', 'Waterdeep Harbor'),
  ];
  const ids = (query: string) => searchPalette(notes, query).map((result) => result.item.id);

  it('puts exact title and alias matches first, then other name matches, then field matches', () => {
    // Exact title, then prefix titles, then the prefix alias, then fields (exact before substring).
    expect(ids('waterdeep')).toEqual(['a', 'c', 'f', 'd', 'b', 'e']);
    expect(ids('city of splendors')).toEqual(['a']);
  });

  it('reports which field matched, and never ranks a field above any name match', () => {
    const results = searchPalette(notes, 'open lord');
    expect(results).toEqual([
      { item: notes[4], matchedName: 'Open Lord of Waterdeep', matchedBy: 'field', matchedField: 'Status', score: 800 },
    ]);
    // "Durnan" has a scattered-letter title match (score 200); still beats any field.
    const withExactField = searchPalette(
      [...notes, note('g', 'Thing', { fields: [{ label: 'Status', text: 'drn' }] })],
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
    expect(searchPalette(reversed, 'waterdeep').map((r) => r.item.id)).toEqual(ids('waterdeep'));
  });
});

describe('searchPalette: maps', () => {
  it('finds maps by title, ranked with notes, a note first when the titles are equal', () => {
    const all = [
      map('m1', 'Waterdeep'),
      note('n1', 'Waterdeep'),
      map('m2', 'Sword Coast'),
      note('n2', 'Waterdeep Guard'),
    ];
    expect(searchPalette(all, 'waterdeep').map((r) => [r.item.kind, r.item.id])).toEqual([
      ['note', 'n1'],
      ['map', 'm1'],
      ['note', 'n2'],
    ]);
    expect(searchPalette(all, 'sword')).toMatchObject([{ item: { kind: 'map', id: 'm2' }, matchedBy: 'title' }]);
  });
});

describe('body search', () => {
  it('prepares body text: markdown markers and link URLs dropped, whitespace joined', () => {
    expect(toSearchText('# The **Yawning** Portal\n\n- a _deep_ well\n[map](https://x.example/y)').text).toBe(
      'The Yawning Portal a deep well map',
    );
    expect(toSearchText('ÀB İ').folded).toBe('àb İ');
  });

  it('requires every word, as substrings, and scores phrases and word starts higher', () => {
    const body = toSearchText('The red dragon sleeps under the mountain');
    expect(scoreBody(queryWords('Dragon'), body)).toBe(2);
    expect(scoreBody(queryWords('ragon'), body)).toBe(1);
    expect(scoreBody(queryWords('red dragon'), body)).toBe(4);
    expect(scoreBody(queryWords('dragon red'), body)).toBe(2);
    expect(scoreBody(queryWords('red wyvern'), body)).toBe(0);
    // Scattered letters don't match body text.
    expect(scoreBody(queryWords('rdgn'), body)).toBe(0);
  });

  it('searches wikilinks by what they show, never by their ids', () => {
    const id = '0f8e2c4a-1b2c-4d3e-8f90-123456789abc';
    const titleOf = () => 'Durnan';
    const stored = `Ask [[id:${id}]] about [[map:${id}|the old map]].`;
    const body = toSearchText(bodyToPlainText(stored, titleOf));
    expect(body.text).toBe('Ask Durnan about the old map.');
    expect(scoreBody(queryWords('durnan'), body)).toBeGreaterThan(0);
    expect(scoreBody(queryWords('old map'), body)).toBeGreaterThan(0);
    for (const query of ['0f8e2c4a', id, 'id:', 'map:', '[[']) {
      expect(scoreBody(queryWords(query), body)).toBe(0);
    }
  });

  it('cuts a snippet around the first match, with every word highlighted', () => {
    const words = queryWords('dragon');
    expect(bodySnippet(words, toSearchText('A Dragon, a dragon!'))).toEqual({
      text: 'A Dragon, a dragon!',
      highlights: [
        [2, 8],
        [12, 18],
      ],
    });

    const long = toSearchText(`${'filler words here '.repeat(10)}the red dragon sleeps${' and more text'.repeat(20)}`);
    const snippet = bodySnippet(queryWords('red dragon'), long);
    expect(snippet.text.startsWith('…')).toBe(true);
    expect(snippet.text.endsWith('…')).toBe(true);
    expect(snippet.text.length).toBeLessThan(120);
    const marked = snippet.highlights.map(([start, end]) => snippet.text.slice(start, end));
    expect(marked).toEqual(['red dragon']);
    // Cut at spaces, so no word is split at either end.
    expect(snippet.text).toMatch(/^…\S+ .* \S+…$/);
    expect(long.text.includes(snippet.text.slice(1, -1))).toBe(true);
  });

  it('marks the phrase where the words appear together, else each word, merging overlaps', () => {
    expect(bodySnippet(queryWords('the inn'), toSearchText('Then the inn burned')).highlights).toEqual([[5, 12]]);
    expect(bodySnippet(queryWords('inn the'), toSearchText('Then the inn')).highlights).toEqual([
      [0, 3],
      [5, 8],
      [9, 12],
    ]);
    expect(bodySnippet(queryWords('drag dragon'), toSearchText('dragon')).highlights).toEqual([[0, 6]]);
  });

  it('ranks body matches after every name and field match, phrases first, then by title', () => {
    const all = [
      note('1', 'Zed', { body: 'He saw the red dragon.' }),
      note('2', 'Amber', { body: 'A dragon, colored red.' }),
      note('3', 'Red Dragon Inn'),
      note('4', 'Bree', { fields: [{ label: 'Status', text: 'Red dragon hunter' }], body: 'red dragon' }),
      note('5', 'Cole', { body: 'The red dragon again' }),
      note('6', 'Nothing', { body: 'A blue drake.' }),
    ];
    const results = searchPalette(all, 'red dragon');
    expect(results.map((r) => [r.item.id, r.matchedBy])).toEqual([
      ['3', 'title'],
      ['4', 'field'],
      ['5', 'body'],
      ['1', 'body'],
      ['2', 'body'],
    ]);
    expect(results[2]?.snippet).toEqual({
      text: 'The red dragon again',
      highlights: [[4, 14]],
    });
    expect(results[0]?.snippet).toBeUndefined();
    expect(searchPalette([...all].reverse(), 'red dragon')).toEqual(results);
  });

  it('keeps the result limit across all groups', () => {
    const many = Array.from({ length: 50 }, (_, i) =>
      note(String(i).padStart(2, '0'), `Note ${i}`, { body: 'goblin' }),
    );
    expect(searchPalette(many, 'goblin', 30)).toHaveLength(30);
  });
});
