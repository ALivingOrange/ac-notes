import { describe, expect, it } from 'vitest';
import { compareByTitle, compareNames } from './compare';

describe('compareNames', () => {
  it('sorts the same way as localeCompare ignoring case and accents', () => {
    const names = ['waterdeep', 'Baldur’s Gate', 'Évreux', 'abyss', 'Abyss', 'Zhentil Keep', '10 Towns', 'ñ', 'n'];
    const expected = [...names].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    expect([...names].sort(compareNames)).toEqual(expected);
    expect(compareNames('Volo', 'volo')).toBe(0);
  });
});

describe('compareByTitle', () => {
  it('breaks ties between equal titles by id', () => {
    const notes = [
      { id: 'b', title: 'Volo' },
      { id: 'a', title: 'volo' },
      { id: 'c', title: 'Abyss' },
    ];
    expect([...notes].sort(compareByTitle).map((note) => note.id)).toEqual(['c', 'a', 'b']);
  });
});
