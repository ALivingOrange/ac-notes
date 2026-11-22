import { describe, expect, it } from 'vitest';
import type { Note, TemplateType } from '../db/schema';
import {
  buildTagIndex,
  childTags,
  noteTags,
  normalizeTag,
  parentTag,
  tagName,
  tagPage,
  withTags,
  type TagGroup,
} from './tags';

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

function titles(groups: TagGroup[]): string[] {
  return groups.flatMap((g) => g.entries.map((e) => e.note.title));
}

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
    expect(titles(tagPage(index, notes, 'weapons').withSubtags)).toEqual(['Anduril', 'Dagger']);
    expect(titles(tagPage(index, notes, 'weapons/slashing').withSubtags)).toEqual(['Anduril']);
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
    expect(page.direct.map((g) => g.template)).toEqual(['npc', 'item']);
    expect(page.direct[0]?.entries.map((e) => e.note.title)).toEqual(['Amy', 'Zed']);
    expect(page.withSubtags).toEqual([]);
    expect(page.ancestors).toEqual([]);
  });

  it('gives the ancestors and children', () => {
    const notes = [note('1', 'A', 'npc', ['w/s/l/x'])];
    const page = tagPage(buildTagIndex(notes), notes, 'w/s/l');
    expect(page.name).toBe('l');
    expect(page.ancestors).toEqual(['w', 'w/s']);
    expect(page.children.map((c) => c.path)).toEqual(['w/s/l/x']);
  });

  it('gives the children of a tag with one ancestor', () => {
    const notes = [note('1', 'A', 'npc', ['w/s/l'])];
    const page = tagPage(buildTagIndex(notes), notes, 'w/s');
    expect(page.ancestors).toEqual(['w']);
    expect(page.children.map((c) => c.path)).toEqual(['w/s/l']);
  });
});

describe('tagPage with child tags', () => {
  it('has a direct section and a lower one that labels each note with its tags', () => {
    const notes = [
      note('1', 'Anduril', 'item', ['weapons/slashing/longswords']),
      note('2', 'Dagger', 'item', ['weapons']),
    ];
    const page = tagPage(buildTagIndex(notes), notes, 'weapons');
    expect(titles(page.direct)).toEqual(['Dagger']);
    expect(page.direct[0]?.entries[0]?.tags).toEqual([]);
    expect(page.withSubtags[0]?.entries.map((e) => [e.note.title, e.tags])).toEqual([
      ['Anduril', ['weapons/slashing/longswords']],
      ['Dagger', ['weapons']],
    ]);
  });

  it('leaves the direct section empty when only subtags are used, even a grandchild', () => {
    const notes = [note('1', 'A', 'npc', ['w/s/l'])];
    const page = tagPage(buildTagIndex(notes), notes, 'w');
    expect(page.direct).toEqual([]);
    expect(page.withSubtags).toHaveLength(1);
    expect(page.withSubtags[0]?.entries[0]?.tags).toEqual(['w/s/l']);
  });

  it('lists several matching tags in order, skipping unrelated ones, in the index spelling', () => {
    const notes = [
      note('1', 'Both', 'item', ['weapons/slashing', 'Weapons/Piercing', 'armor'], 5),
      note('2', 'Old', 'item', ['weapons/piercing'], 1),
    ];
    const page = tagPage(buildTagIndex(notes), notes, 'weapons');
    const both = page.withSubtags[0]?.entries.find((e) => e.note.title === 'Both');
    expect(both?.tags).toEqual(['weapons/piercing', 'weapons/slashing']);
  });
});
