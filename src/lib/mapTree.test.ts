import { describe, expect, it } from 'vitest';
import type { CampaignMap, LinkIndexEntry } from '../db/schema';
import { makeParentLookup } from './mapNavigation';
import {
  buildMapTree,
  parseExpandedMapIds,
  serializeExpandedMapIds,
  treeAncestorIds,
  type MapTreeNode,
} from './mapTree';

function map(id: string, title: string, primaryParentMapId?: string): CampaignMap {
  const result: CampaignMap = { id, campaignId: 'c', title, imageBlobId: `img-${id}`, createdAt: 1, updatedAt: 1 };
  if (primaryParentMapId) result.primaryParentMapId = primaryParentMapId;
  return result;
}

function pinLink(fromMapId: string, toMapId: string): LinkIndexEntry {
  return { sourceKind: 'map', sourceId: fromMapId, targetKind: 'map', targetId: toMapId, via: 'pin' };
}

/** The tree as nested titles, to compare shapes at a glance. */
function shape(nodes: MapTreeNode[]): unknown[] {
  return nodes.map((node) => (node.children.length ? { [node.map.title]: shape(node.children) } : node.map.title));
}

function treeShape(maps: CampaignMap[], links: LinkIndexEntry[] = []): unknown[] {
  return shape(buildMapTree(maps, makeParentLookup(maps, links)).roots);
}

describe('buildMapTree', () => {
  it('puts each map under its zoom-out parent, sorted by title', () => {
    const maps = [
      map('city', 'Waterdeep', 'coast'),
      map('coast', 'Sword Coast', 'world'),
      map('world', 'World'),
      map('north', 'The North', 'world'),
      map('alone', 'Abyss'),
    ];
    expect(treeShape(maps)).toEqual(['Abyss', { World: [{ 'Sword Coast': ['Waterdeep'] }, 'The North'] }]);
  });

  it('uses pins when there is no primary parent, as zooming out does', () => {
    const maps = [map('world', 'World'), map('b', 'B'), map('city', 'City')];
    expect(treeShape(maps, [pinLink('world', 'city'), pinLink('b', 'city')])).toEqual([{ B: ['City'] }, 'World']);
  });

  it('puts a map whose parent is missing at the root', () => {
    const maps = [map('city', 'City', 'deleted')];
    const tree = buildMapTree(maps, () => 'deleted');
    expect(shape(tree.roots)).toEqual(['City']);
    expect(tree.parentIds.get('city')).toBeUndefined();
  });

  it('breaks a loop at its first map by title', () => {
    const maps = [map('b', 'Bravo', 'a'), map('a', 'Alpha', 'b'), map('c', 'Charlie', 'b')];
    expect(treeShape(maps)).toEqual([{ Alpha: [{ Bravo: ['Charlie'] }] }]);
  });

  it('breaks a loop made of pins the same way', () => {
    const maps = [map('a', 'Alpha'), map('b', 'Bravo')];
    expect(treeShape(maps, [pinLink('a', 'b'), pinLink('b', 'a')])).toEqual([{ Alpha: ['Bravo'] }]);
  });

  it('breaks a longer loop the same way whatever order the maps come in', () => {
    const maps = [map('a', 'Alpha', 'c'), map('b', 'Bravo', 'a'), map('c', 'Charlie', 'b'), map('d', 'Delta', 'c')];
    const expected = [{ Alpha: [{ Bravo: [{ Charlie: ['Delta'] }] }] }];
    expect(treeShape(maps)).toEqual(expected);
    expect(treeShape([...maps].reverse())).toEqual(expected);
  });

  it('breaks each of two loops separately', () => {
    const maps = [map('a', 'A', 'b'), map('b', 'B', 'a'), map('y', 'Y', 'z'), map('z', 'Z', 'y')];
    expect(treeShape(maps)).toEqual([{ A: ['B'] }, { Y: ['Z'] }]);
  });

  it('shows every map exactly once', () => {
    const maps = [map('a', 'A', 'b'), map('b', 'B', 'c'), map('c', 'C', 'a'), map('d', 'D', 'a'), map('e', 'E')];
    const seen: string[] = [];
    const visit = (nodes: MapTreeNode[]) =>
      nodes.forEach((node) => {
        seen.push(node.map.id);
        visit(node.children);
      });
    visit(buildMapTree(maps, makeParentLookup(maps, [])).roots);
    expect(seen.sort()).toEqual(['a', 'b', 'c', 'd', 'e']);
  });
});

describe('treeAncestorIds', () => {
  it('lists the maps above, outermost first', () => {
    const maps = [map('world', 'World'), map('coast', 'Coast', 'world'), map('city', 'City', 'coast')];
    const tree = buildMapTree(maps, makeParentLookup(maps, []));
    expect(treeAncestorIds(tree, 'city')).toEqual(['world', 'coast']);
    expect(treeAncestorIds(tree, 'world')).toEqual([]);
    expect(treeAncestorIds(tree, 'unknown')).toEqual([]);
  });

  it('follows the tree, not the loop', () => {
    const maps = [map('a', 'Alpha', 'b'), map('b', 'Bravo', 'a')];
    const tree = buildMapTree(maps, makeParentLookup(maps, []));
    expect(treeAncestorIds(tree, 'a')).toEqual([]);
    expect(treeAncestorIds(tree, 'b')).toEqual(['a']);
  });
});

describe('expanded map ids', () => {
  it('round-trips, sorted', () => {
    expect(serializeExpandedMapIds(new Set(['b', 'a']))).toBe('["a","b"]');
    expect([...parseExpandedMapIds('["a","b"]')]).toEqual(['a', 'b']);
  });

  it('ignores anything unreadable', () => {
    expect(parseExpandedMapIds(undefined).size).toBe(0);
    expect(parseExpandedMapIds('not json').size).toBe(0);
    expect(parseExpandedMapIds('{"a":1}').size).toBe(0);
    expect([...parseExpandedMapIds('["a",2,null]')]).toEqual(['a']);
  });
});
