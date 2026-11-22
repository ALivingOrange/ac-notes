import { describe, expect, it } from 'vitest';
import type { CampaignMap, LinkIndexEntry, LinkKind, LinkVia, Note, TemplateType } from '../db/schema';
import { buildLocalGraph, layoutLocalGraph, type LocalGraph } from './localGraph';

function note(id: string, title: string, template: TemplateType = 'blank'): Note {
  return { id, campaignId: 'c', title, aliases: [], template, fields: {}, body: '', createdAt: 0, updatedAt: 0 };
}
function map(id: string, title: string): CampaignMap {
  return { id, campaignId: 'c', title, imageBlobId: 'i', createdAt: 0, updatedAt: 0 };
}
function row(
  sourceKind: LinkKind,
  sourceId: string,
  targetKind: LinkKind,
  targetId: string,
  via: LinkVia = 'wikilink',
): LinkIndexEntry {
  return { sourceKind, sourceId, targetKind, targetId, via };
}

const center = { kind: 'note', id: 'me' } as const;
const notes = (list: Note[]) => new Map(list.map((n) => [n.id, n]));
const maps = (list: CampaignMap[]) => new Map(list.map((m) => [m.id, m]));

describe('buildLocalGraph', () => {
  it('colors by template, map, and deleted target', () => {
    const graph = buildLocalGraph(
      center,
      [
        row('note', 'me', 'note', 'a'),
        row('note', 'me', 'note', 'b'),
        row('note', 'me', 'note', 'c'),
        row('note', 'me', 'map', 'm'),
        row('note', 'me', 'note', 'gone'),
      ],
      [],
      notes([note('me', 'Me', 'npc'), note('a', 'A', 'location'), note('b', 'B', 'npc'), note('c', 'C', 'item')]),
      maps([map('m', 'M')]),
    );
    const colors = Object.fromEntries(graph.neighbors.map((n) => [n.id, n.color]));
    expect(colors).toEqual({ a: 'location', b: 'character', c: 'note', m: 'map', gone: 'broken' });
    expect(graph.neighbors.find((n) => n.id === 'gone')?.title).toBe('Deleted note');
    expect(graph.center.color).toBe('character');
  });

  it('lists a neighbor once and merges its direction', () => {
    const graph = buildLocalGraph(
      center,
      [row('note', 'me', 'note', 'a'), row('note', 'me', 'note', 'a', 'field'), row('note', 'me', 'note', 'b')],
      [row('note', 'a', 'note', 'me'), row('note', 'c', 'note', 'me')],
      notes([note('me', 'Me'), note('a', 'A'), note('b', 'B'), note('c', 'C')]),
      maps([]),
    );
    expect(graph.neighbors.map((n) => [n.id, n.direction])).toEqual([
      ['a', 'both'],
      ['b', 'out'],
      ['c', 'in'],
    ]);
  });

  it('skips missing sources and self-links, and names untitled notes', () => {
    const graph = buildLocalGraph(
      center,
      [row('note', 'me', 'note', 'me')],
      [row('note', 'gone', 'note', 'me'), row('note', 'me', 'note', 'me'), row('map', 'm', 'note', 'me')],
      notes([note('me', 'Me')]),
      maps([map('m', '')]),
    );
    expect(graph.neighbors.map((n) => n.title)).toEqual(['Untitled']);
  });

  it('sorts neighbors by title', () => {
    const graph = buildLocalGraph(
      center,
      [row('note', 'me', 'note', 'z'), row('note', 'me', 'note', 'a')],
      [],
      notes([note('me', 'Me'), note('z', 'Zed'), note('a', 'apple')]),
      maps([]),
    );
    expect(graph.neighbors.map((n) => n.title)).toEqual(['apple', 'Zed']);
  });
});

function graphOf(count: number): LocalGraph {
  const make = (i: number) => ({
    kind: 'note' as const,
    id: `n${i}`,
    title: `N${i}`,
    color: 'note' as const,
    direction: 'out' as const,
  });
  return { center: make(-1), neighbors: Array.from({ length: count }, (_, i) => make(i)) };
}

describe('layoutLocalGraph', () => {
  it('is deterministic and keeps everything inside the box', () => {
    for (const count of [1, 5, 13, 30]) {
      const a = layoutLocalGraph(graphOf(count), 320, 260);
      const b = layoutLocalGraph(graphOf(count), 320, 260);
      expect(a).toEqual(b);
      for (const p of [a.center, ...a.neighbors]) {
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x).toBeLessThanOrEqual(320);
        expect(p.y).toBeGreaterThanOrEqual(0);
        expect(p.y).toBeLessThanOrEqual(260);
      }
    }
  });

  it('puts one neighbor straight above the center', () => {
    const placed = layoutLocalGraph(graphOf(1), 320, 260);
    expect(placed.center.x).toBe(160);
    expect(placed.neighbors).toHaveLength(1);
    expect(placed.neighbors[0]?.x).toBeCloseTo(160);
    expect(placed.neighbors[0]?.y).toBeLessThan(130);
  });

  it('alternates two rings past 12 neighbors', () => {
    const placed = layoutLocalGraph(graphOf(13), 320, 260);
    const radii = placed.neighbors.map((p) => Math.hypot(p.x - 160, p.y - 130));
    expect(new Set(radii.map((r) => Math.round(r))).size).toBe(2);
    expect(radii[0] ?? 0).toBeLessThan(radii[1] ?? 0);
  });
});
