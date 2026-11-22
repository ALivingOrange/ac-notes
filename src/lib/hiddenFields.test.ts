import { describe, expect, it } from 'vitest';
import type { LinkRef } from '../db/schema';
import { hiddenFields, hiddenFieldsHint } from './hiddenFields';

const link: LinkRef = { kind: 'note', id: 'n1' };

describe('hiddenFields', () => {
  it('is undefined when every filled field is shown', () => {
    expect(hiddenFields('npc', { location: link, status: 'Alive' })).toBeUndefined();
    expect(hiddenFields('blank', {})).toBeUndefined();
  });

  it('never counts the main image as a hidden field', () => {
    expect(hiddenFields('npc', { mainImage: 'some-id' })).toBeUndefined();
    expect(hiddenFieldsHint('blank', { mainImage: 'some-id', faction: link })?.startsWith('1 hidden field')).toBe(true);
  });

  it('never counts the session number as a hidden field', () => {
    expect(hiddenFields('npc', { sessionNumber: '4' })).toBeUndefined();
  });

  it('ignores empty text', () => {
    expect(hiddenFields('blank', { status: '  ' })).toBeUndefined();
  });

  it('names the one template that has all of them', () => {
    expect(hiddenFields('blank', { faction: link, location: link })).toEqual({
      labels: ['Location', 'Faction'],
      templates: ['npc'],
      allInOne: true,
    });
  });

  it('names every template that has all of them, in the fixed order', () => {
    expect(hiddenFields('lore', { location: link })).toEqual({
      labels: ['Location'],
      templates: ['npc', 'item'],
      allInOne: true,
    });
  });

  it('names each template with some of them when none has all', () => {
    expect(hiddenFields('blank', { owner: link, status: 'Dead' })).toEqual({
      labels: ['Status', 'Owner'],
      templates: ['npc', 'item'],
      allInOne: false,
    });
  });

  it('keeps fields the current template shows out of the list', () => {
    expect(hiddenFields('item', { location: link, faction: link })?.labels).toEqual(['Faction']);
  });

  it('lists unknown keys last, by key', () => {
    expect(hiddenFields('npc', { zeta: 'z', alpha: 'a', leader: link })).toEqual({
      labels: ['Leader', 'alpha', 'zeta'],
      templates: ['faction'],
      allInOne: false,
    });
  });

  it('gives the same answer whatever order the fields were stored in', () => {
    const a = hiddenFields('blank', { status: 'x', regionMap: link, leader: link });
    const b = hiddenFields('blank', { leader: link, regionMap: link, status: 'x' });
    expect(a).toEqual(b);
  });
});

describe('hiddenFieldsHint', () => {
  it('says which fields and where to find them', () => {
    expect(hiddenFieldsHint('blank', { location: link, faction: link })).toBe(
      '2 hidden fields from Character (location, faction) — switch back to show them',
    );
    expect(hiddenFieldsHint('lore', { location: link })).toBe(
      '1 hidden field from Character or Item (location) — switch back to show it',
    );
    expect(hiddenFieldsHint('blank', { owner: link, status: 'Dead' })).toBe(
      '2 hidden fields from Character and Item (status, owner) — switch templates to show them',
    );
  });

  it('says so when no template shows them', () => {
    expect(hiddenFieldsHint('npc', { mood: 'grim' })).toBe('1 hidden field (mood) that no template shows');
  });

  it('is undefined when nothing is hidden', () => {
    expect(hiddenFieldsHint('npc', { status: 'Alive' })).toBeUndefined();
  });
});
