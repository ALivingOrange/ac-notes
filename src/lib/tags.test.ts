import { describe, expect, it } from 'vitest';
import type { Note, TemplateType } from '../db/schema';
import { buildTagIndex, childTags, noteTags, normalizeTag, parentTag, tagName, tagPage, withTags } from './tags';

function note(id: string, title: string, template: TemplateType, tags: string[], createdAt = 1): Note {
  return {
    id,
    campaignId: 'c',
    title,
    aliases: [],
    template,
    fields: withTags({}, tags),
    body: '',
    createdAt,
    updatedAt: createdAt,
  };
}

describe('normalizeTag', () => {
  it('tidies segments and drops a leading #', () => {
    expect(normalizeTag('  #Weapons / slashing //  long   swords ')).toBe('Weapons/slashing/long swords');
    expect(normalizeTag('#')).toBe('');
  });
});

describe('noteTags and withTags', () => {
  it('round-trips, drops repeats ignoring case, and removes the field when empty', () => {
    const fields = withTags({}, ['Act 2', 'act 2', '#loot']);
    expect(noteTags({ fields })).toEqual(['Act 2', 'loot']);
    expect(withTags(fields, [])).toEqual({});
  });

  it('reads anything unreadable as no tags', () => {
    expect(noteTags({ fields: { tags: 'nope' } })).toEqual([]);
    expect(noteTags({ fields: { tags: '{"a":1}' } })).toEqual([]);
    expect(noteTags({ fields: { tags: { kind: 'note', id: 'x' } } })).toEqual([]);
  });
});

describe('hierarchy', () => {
  it('names and parents', () => {
    expect(tagName('weapons/slashing/longswords')).toBe('longswords');
    expect(parentTag('weapons/slashing')).toBe('weapons');
    expect(parentTag('weapons')).toBeUndefined();
  });

  it('counts a tag toward every ancestor and adds the ancestors to the index', () => {
    const notes = [
      note('1', 'Anduril', 'item', ['weapons/slashing/longswords']),
      note('2', 'Dagger', 'item', ['weapons']),
    ];
    const index = buildTagIndex(notes);
    expect([...index.keys()]).toEqual(['weapons', 'weapons/slashing', 'weapons/slashing/longswords']);
    expect(tagPage(index, notes, 'weapons').groups[0]?.notes.map((n) => n.title)).toEqual(['Anduril', 'Dagger']);
    expect(tagPage(index, notes, 'weapons/slashing').groups[0]?.notes.map((n) => n.title)).toEqual(['Anduril']);
    expect(childTags(index, 'weapons').map((t) => t.path)).toEqual(['weapons/slashing']);
  });

  it('uses the spelling of the oldest note', () => {
    const notes = [note('b', 'B', 'npc', ['Weapons/Axes'], 5), note('a', 'A', 'npc', ['weapons/axes'], 1)];
    expect(buildTagIndex(notes).get('weapons/axes')?.path).toBe('weapons/axes');
  });
});

describe('tagPage', () => {
  it('groups by template order, sorts by title, and omits empty templates', () => {
    const notes = [
      note('1', 'Zed', 'npc', ['x']),
      note('2', 'Amy', 'npc', ['x']),
      note('3', 'Orb', 'item', ['x']),
      note('4', 'Other', 'location', ['y']),
    ];
    const page = tagPage(buildTagIndex(notes), notes, 'x');
    expect(page.groups.map((g) => g.template)).toEqual(['npc', 'item']);
    expect(page.groups[0]?.notes.map((n) => n.title)).toEqual(['Amy', 'Zed']);
    expect(page.parent).toBeUndefined();
  });

  it('gives the parent and children', () => {
    const notes = [note('1', 'A', 'npc', ['w/s/l'])];
    const page = tagPage(buildTagIndex(notes), notes, 'w/s');
    expect(page.name).toBe('s');
    expect(page.parent).toBe('w');
    expect(page.children.map((c) => c.path)).toEqual(['w/s/l']);
  });
});
