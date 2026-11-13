import { describe, expect, it } from 'vitest';
import { externalChange } from './noteConflict';

describe('externalChange', () => {
  it('ignores a note that is not newer', () => {
    expect(externalChange(5, { updatedAt: 5 }, true)).toBe('none');
    expect(externalChange(5, { updatedAt: 4 }, false)).toBe('none');
  });
  it('reloads a newer note when nothing is unsaved', () => {
    expect(externalChange(5, { updatedAt: 6 }, false)).toBe('reload');
  });
  it('reports a conflict when there are unsaved edits', () => {
    expect(externalChange(5, { updatedAt: 6 }, true)).toBe('conflict');
  });
});
