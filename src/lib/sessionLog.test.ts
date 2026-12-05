import { describe, expect, it } from 'vitest';
import type { CampaignMap, LinkIndexEntry, Note } from '../db/schema';
import {
  appendLogLine,
  hasLogLine,
  mapCreatedLine,
  relevantLine,
  removeLogLine,
  sessionBookmarkState,
  sessionItems,
} from './sessionLog';

const note = (id: string, title: string): Note => ({
  id,
  campaignId: 'c',
  title,
  aliases: [],
  template: 'blank',
  fields: {},
  body: '',
  createdAt: 1,
  updatedAt: 1,
});
const map = (id: string, title: string): CampaignMap => ({
  id,
  campaignId: 'c',
  title,
  imageBlobId: 'img',
  createdAt: 1,
  updatedAt: 1,
});
const link = (
  sourceKind: 'note' | 'map',
  sourceId: string,
  targetKind: 'note' | 'map',
  targetId: string,
  via: LinkIndexEntry['via'] = 'wikilink',
): LinkIndexEntry => ({ sourceKind, sourceId, targetKind, targetId, via });

describe('log lines', () => {
  it('writes stored wikilinks without display text', () => {
    expect(relevantLine({ kind: 'note', id: 'a' })).toBe('- [[id:a]] deemed relevant');
    expect(relevantLine({ kind: 'map', id: 'm' })).toBe('- [[map:m]] deemed relevant');
    expect(mapCreatedLine('m')).toBe('- [[map:m]] created');
  });

  it('appends to an empty body, under a bullet, or after other text', () => {
    expect(appendLogLine('', '- x')).toBe('- x');
    expect(appendLogLine('  \n', '- x')).toBe('- x');
    expect(appendLogLine('- a\n', '- x')).toBe('- a\n- x');
    expect(appendLogLine('Notes here\n\n', '- x')).toBe('Notes here\n\n- x');
  });

  it('finds a line ignoring surrounding spaces', () => {
    expect(hasLogLine('a\n  - x  \nb', '- x')).toBe(true);
    expect(hasLogLine('a\n- xy', '- x')).toBe(false);
  });

  it('removes every copy and tidies blank lines', () => {
    expect(removeLogLine('Text\n\n- x\n\nMore', '- x')).toBe('Text\n\nMore');
    expect(removeLogLine('- a\n- x\n- x', '- x')).toBe('- a');
    expect(removeLogLine('Text\n\n- x', '- x')).toBe('Text');
    const body = 'nothing here\n\n\n\nat all';
    expect(removeLogLine(body, '- x')).toBe(body);
  });
});

describe('sessionItems', () => {
  const notes = new Map(
    [note('n1', 'bravo'), note('n2', 'Alpha'), note('s', 'Session 1'), note('n3', 'Zed')].map((n) => [n.id, n]),
  );
  const maps = new Map([map('m1', 'Charlie'), map('m2', 'alpha')].map((m) => [m.id, m]));

  it('mixes notes and maps by title, then id, without repeats', () => {
    const outgoing = [link('note', 's', 'map', 'm1'), link('note', 's', 'note', 'n1'), link('note', 's', 'note', 'n2')];
    const incoming = [
      link('note', 'n1', 'note', 's'),
      link('note', 'n3', 'note', 's'),
      link('note', 's', 'note', 's'),
      link('map', 'm2', 'note', 's', 'pin'),
      link('note', 'n2', 'note', 's', 'field'),
    ];
    const items = sessionItems('s', outgoing, incoming, notes, maps);
    expect(items.map((i) => (i.kind === 'note' ? i.note.id : i.map.id))).toEqual(['n2', 'n1', 'm1', 'n3']);
  });

  it('skips deleted targets and the session itself', () => {
    const outgoing = [
      link('note', 's', 'note', 'gone'),
      link('note', 's', 'map', 'gone'),
      link('note', 's', 'note', 's'),
    ];
    expect(sessionItems('s', outgoing, [], notes, maps)).toEqual([]);
  });

  it('breaks title ties by id', () => {
    const items = sessionItems('s', [link('note', 's', 'map', 'm2'), link('note', 's', 'note', 'n2')], [], notes, maps);
    expect(items.map((i) => i.kind)).toEqual(['map', 'note']); // same title ignoring case, so id m2 comes before n2
  });
});

describe('sessionBookmarkState', () => {
  const target = { kind: 'note', id: 'n1' } as const;
  const session = { ...note('s1', 'Session 1'), body: '' };

  it('is hidden with no session, and for the session note itself', () => {
    expect(sessionBookmarkState(undefined, target, false)).toBe('hidden');
    expect(sessionBookmarkState(session, { kind: 'note', id: 's1' }, false)).toBe('hidden');
  });

  it('is available when the session does not include the target', () => {
    expect(sessionBookmarkState(session, target, false)).toBe('available');
    // A map with the session note's id is still a map.
    expect(sessionBookmarkState(session, { kind: 'map', id: 's1' }, false)).toBe('available');
  });

  it('is bookmarked when the log has the line, even if also in the session otherwise', () => {
    const logged = { ...session, body: relevantLine(target) };
    expect(sessionBookmarkState(logged, target, true)).toBe('bookmarked');
    expect(sessionBookmarkState(logged, target, false)).toBe('bookmarked');
  });

  it('is locked when in the session for another reason', () => {
    expect(sessionBookmarkState(session, target, true)).toBe('locked');
  });
});
