import { describe, expect, it } from 'vitest';
import {
  buildNameIndex,
  findOpenWikilink,
  parseBody,
  resolveName,
  serializeBody,
  toEditor,
  toStorage,
  wikilinkFor,
  type NamedMap,
  type NamedNote,
} from './wikilinks';

function note(id: string, title: string, aliases: string[] = [], createdAt = 1): NamedNote {
  return { id, title, aliases, createdAt };
}

function map(id: string, title: string, createdAt = 1): NamedMap {
  return { id, title, createdAt };
}

function lookups(notes: NamedNote[], maps: NamedMap[] = []) {
  return {
    index: buildNameIndex(notes, maps),
    notesById: new Map(notes.map((n) => [n.id, n])),
    mapsById: new Map(maps.map((m) => [m.id, m])),
  };
}

/** What the `[[` autocomplete passes for a note. */
function asNote(n: NamedNote) {
  return { kind: 'note' as const, id: n.id, title: n.title };
}

describe('parseBody / serializeBody', () => {
  it('splits text and the kinds of link', () => {
    expect(
      parseBody('Met [[Volo]] at [[id:abc|the inn]]. See [[id:def]], [[map:m1|the map]] and [[Volo|him]].'),
    ).toEqual([
      { type: 'text', text: 'Met ' },
      { type: 'titleLink', title: 'Volo' },
      { type: 'text', text: ' at ' },
      { type: 'idLink', kind: 'note', id: 'abc', display: 'the inn' },
      { type: 'text', text: '. See ' },
      { type: 'idLink', kind: 'note', id: 'def' },
      { type: 'text', text: ', ' },
      { type: 'idLink', kind: 'map', id: 'm1', display: 'the map' },
      { type: 'text', text: ' and ' },
      { type: 'titleLink', title: 'Volo', display: 'him' },
      { type: 'text', text: '.' },
    ]);
  });

  it.each([
    '',
    'No links here, just [a markdown](link) and [single] brackets.',
    '[[Volo]]',
    '[[ Volo ]] keeps its spaces',
    '[[id:3f2a|Display text]] then [[id:3f2a]]',
    '[[map:3f2a|Display text]] then [[map:3f2a]]',
    'Unclosed [[Volo and [[Volo|',
    'Empty parts [[]] and [[Volo|]] are plain text',
    'Nested [[[Volo]]] brackets',
    'Links never span lines: [[Vo\nlo]]',
    'Line one [[A]]\nLine two [[B|b]]\n',
  ])('round-trips %j exactly', (text) => {
    expect(serializeBody(parseBody(text))).toBe(text);
  });
});

describe('resolving names', () => {
  it('matches titles and aliases case-insensitively, ignoring outer spaces', () => {
    const index = buildNameIndex([note('volo', 'Volothamp Geddarm', ['Volo', 'The Writer'])]);

    expect(resolveName(index, 'volothamp geddarm')).toEqual({ kind: 'note', id: 'volo', matchedBy: 'title' });
    expect(resolveName(index, '  VOLO ')).toEqual({ kind: 'note', id: 'volo', matchedBy: 'alias' });
    expect(resolveName(index, 'the writer')).toEqual({ kind: 'note', id: 'volo', matchedBy: 'alias' });
    expect(resolveName(index, 'Vol')).toBeUndefined();
  });

  it('picks the same note every time when names collide: title beats alias, then oldest note', () => {
    const notes = [
      note('newer-guard', 'Guard', [], 20),
      note('captain', 'Captain Rhee', ['Guard'], 5),
      note('older-guard', 'Guard', [], 10),
    ];
    expect(resolveName(buildNameIndex(notes), 'guard')?.id).toBe('older-guard');
    expect(resolveName(buildNameIndex([...notes].reverse()), 'guard')?.id).toBe('older-guard');
  });
});

describe('resolving names to maps', () => {
  it('matches map titles too', () => {
    const index = buildNameIndex([note('volo', 'Volo')], [map('coast', 'Sword Coast')]);
    expect(resolveName(index, ' sword coast ')).toEqual({ kind: 'map', id: 'coast', matchedBy: 'title' });
  });

  it('picks the same record every time when names collide: note title, then map title, then alias', () => {
    const notes = [note('captain', 'Captain Rhee', ['Waterdeep'], 1), note('city', 'Waterdeep', [], 20)];
    const maps = [
      map('city-map', 'Waterdeep', 5),
      map('old-map', 'Docks', 1),
      map('docks-note-map', 'Captain Rhee', 1),
    ];

    expect(resolveName(buildNameIndex(notes, maps), 'waterdeep')).toMatchObject({ kind: 'note', id: 'city' });
    expect(resolveName(buildNameIndex(notes.slice(1), maps), 'waterdeep')).toMatchObject({ kind: 'note', id: 'city' });
    expect(resolveName(buildNameIndex(notes, maps), 'captain rhee')).toMatchObject({ kind: 'note', id: 'captain' });

    // A map title beats a note's alias.
    const aliasOnly = [note('captain', 'Captain Rhee', ['Waterdeep'], 1)];
    expect(resolveName(buildNameIndex(aliasOnly, maps), 'waterdeep')).toMatchObject({ kind: 'map', id: 'city-map' });
    expect(resolveName(buildNameIndex(aliasOnly, [...maps].reverse()), 'waterdeep')).toMatchObject({
      kind: 'map',
      id: 'city-map',
    });
  });
});

describe('toStorage / toEditor', () => {
  const notes = [note('volo', 'Volo', ['Volothamp']), note('inn', 'Yawning Portal')];

  it('stores links by id and shows them by title', () => {
    const { index, notesById } = lookups(notes);
    const stored = toStorage('Met [[volo]] at [[Yawning Portal|the inn]].', index);

    expect(stored).toBe('Met [[id:volo]] at [[id:inn|the inn]].');
    expect(toEditor(stored, notesById, index)).toBe('Met [[Volo]] at [[Yawning Portal|the inn]].');
  });

  it('keeps the alias as display text when linking through an alias', () => {
    const { index, notesById } = lookups(notes);
    const stored = toStorage('Ask [[Volothamp]].', index);

    expect(stored).toBe('Ask [[id:volo|Volothamp]].');
    expect(toEditor(stored, notesById, index)).toBe('Ask [[Volo|Volothamp]].');
    expect(toStorage(toEditor(stored, notesById, index), index)).toBe(stored);
  });

  it('leaves unknown titles unresolved and links to deleted notes untouched', () => {
    const { index, notesById } = lookups(notes);
    const stored = toStorage('[[Thing]] and [[id:gone|Old friend]]', index);

    expect(stored).toBe('[[Thing]] and [[id:gone|Old friend]]');
    expect(toEditor(stored, notesById, index)).toBe(stored);
  });

  it('stores links to maps with a map: prefix, and shows them by title', () => {
    const { index, notesById, mapsById } = lookups(notes, [map('coast', 'Sword Coast')]);
    const stored = toStorage('Sail the [[sword coast]] or see [[Sword Coast|the map]].', index);

    expect(stored).toBe('Sail the [[map:coast]] or see [[map:coast|the map]].');
    expect(toEditor(stored, notesById, index, mapsById)).toBe(
      'Sail the [[Sword Coast]] or see [[Sword Coast|the map]].',
    );
    // A map that was deleted (or a caller that has no maps) keeps the id form.
    expect(toEditor('[[map:gone]]', notesById, index, mapsById)).toBe('[[map:gone]]');
    expect(toEditor(stored, notesById, index)).toBe(stored);
  });

  it('keeps the id form for a map whose title would resolve to a note', () => {
    const { index, notesById, mapsById } = lookups(
      [note('city', 'Waterdeep')],
      [map('city-map', 'Waterdeep'), map('odd', 'map:odd')],
    );
    const stored = '[[id:city]] [[map:city-map]] [[map:odd]]';

    const editorText = toEditor(stored, notesById, index, mapsById);
    expect(editorText).toBe('[[Waterdeep]] [[map:city-map]] [[map:odd]]');
    expect(toStorage(editorText, index)).toBe(stored);
  });

  it('round-trips stored bodies, even when titles collide or contain link syntax', () => {
    const tricky = [
      ...notes,
      note('guard-1', 'Guard', [], 1),
      note('guard-2', 'Guard', [], 2),
      note('pipe', 'Either|Or'),
      note('untitled', ''),
    ];
    const { index, notesById } = lookups(tricky);
    const stored = '[[id:volo]] [[id:guard-1]] [[id:guard-2]] [[id:pipe]] [[id:untitled|x]] [[id:gone]] [[Thing]]';

    const editorText = toEditor(stored, notesById, index);
    // guard-2's title resolves to guard-1, so it has to stay in id form.
    expect(editorText).toBe('[[Volo]] [[Guard]] [[id:guard-2]] [[id:pipe]] [[id:untitled|x]] [[id:gone]] [[Thing]]');
    expect(toStorage(editorText, index)).toBe(stored);
  });

  it('inserts the id form from autocomplete when the title would resolve elsewhere', () => {
    const guards = [note('guard-1', 'Guard', [], 1), note('guard-2', 'Guard', [], 2)];
    const { index } = lookups(guards);
    expect(wikilinkFor(asNote(guards[0]!), index)).toBe('[[Guard]]');
    expect(wikilinkFor(asNote(guards[1]!), index)).toBe('[[id:guard-2]]');
    expect(wikilinkFor(asNote(guards[1]!), index, 'the other one')).toBe('[[id:guard-2|the other one]]');
    expect(wikilinkFor(asNote(guards[0]!), index, 'bad [display]')).toBe('[[Guard]]');
  });

  it('inserts map links by title, or as map:<id> when a note has the same title', () => {
    const { index } = lookups([note('city', 'Waterdeep')], [map('coast', 'Sword Coast'), map('city-map', 'Waterdeep')]);
    expect(wikilinkFor({ kind: 'map', id: 'coast', title: 'Sword Coast' }, index)).toBe('[[Sword Coast]]');
    expect(wikilinkFor({ kind: 'map', id: 'city-map', title: 'Waterdeep' }, index)).toBe('[[map:city-map]]');
    expect(wikilinkFor({ kind: 'map', id: 'city-map', title: 'Waterdeep' }, index, 'the map')).toBe(
      '[[map:city-map|the map]]',
    );
  });
});

describe('findOpenWikilink', () => {
  it('finds an unfinished [[ before the caret on the same line', () => {
    const text = 'See [[Vol';
    expect(findOpenWikilink(text, text.length)).toEqual({ start: 4, query: 'Vol' });
    expect(findOpenWikilink('[[', 2)).toEqual({ start: 0, query: '' });
    expect(findOpenWikilink('[[A]] then [[B', 14)).toEqual({ start: 11, query: 'B' });
  });

  it('ignores finished links, display text, and earlier lines', () => {
    expect(findOpenWikilink('[[Volo]] ok', 11)).toBeNull();
    expect(findOpenWikilink('[[Volo|him', 10)).toBeNull();
    expect(findOpenWikilink('[[Volo\nnext', 11)).toBeNull();
  });
});
