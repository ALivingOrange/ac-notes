import { describe, expect, it } from 'vitest';
import { DELETED_LABEL, DELETED_TEXT } from './format';

describe('deleted targets', () => {
  it('have one wording, capitalized on its own and lower-case mid-sentence', () => {
    expect(DELETED_LABEL).toEqual({ note: 'Deleted note', map: 'Deleted map' });
    for (const kind of ['note', 'map'] as const) {
      expect(DELETED_TEXT[kind]).toBe(DELETED_LABEL[kind].toLowerCase());
    }
  });
});
