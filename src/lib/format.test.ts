import { describe, expect, it } from 'vitest';
import { DELETED_LABEL, DELETED_TEXT, deleteMapMessage } from './format';

describe('deleted targets', () => {
  it('have one wording, capitalized on its own and lower-case mid-sentence', () => {
    expect(DELETED_LABEL).toEqual({ note: 'Deleted note', map: 'Deleted map' });
    for (const kind of ['note', 'map'] as const) {
      expect(DELETED_TEXT[kind]).toBe(DELETED_LABEL[kind].toLowerCase());
    }
  });
});

describe('deleteMapMessage', () => {
  it('is empty with no pins and no links', () => {
    expect(deleteMapMessage(0, 0)).toBe('');
  });

  it('reassures when pins sit on the map', () => {
    expect(deleteMapMessage(2, 0)).toBe('\n\nDon’t worry, the notes pinned on it will continue to exist.');
  });

  it('warns about links, after the pin line', () => {
    expect(deleteMapMessage(0, 1)).toBe('\n\n1 other note or map links here. Those links will show as broken.');
    const both = deleteMapMessage(1, 3);
    expect(both).toContain('pinned on it');
    expect(both.indexOf('pinned')).toBeLessThan(both.indexOf('3 other notes or maps link'));
  });
});
