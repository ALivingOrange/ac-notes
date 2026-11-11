// The sidebar's map tree: each map sits under the map it zooms out to (see
// `resolveParentMapId` in mapNavigation.ts). Deterministic: the same maps and
// pins always give the same tree, whatever order they are passed in.

import type { CampaignMap } from '../db/schema';
import { compareByTitle } from './compare';

export interface MapTreeNode {
  map: CampaignMap;
  /** Sorted by title. */
  children: MapTreeNode[];
}

export interface MapTree {
  /** Maps with no parent in the tree, sorted by title. */
  roots: MapTreeNode[];
  /** Each map's parent in the tree (undefined at the root). */
  parentIds: ReadonlyMap<string, string | undefined>;
}

/**
 * Builds the tree from the zoom-out parents given by `parentOf`. A parent that
 * isn't among `maps` (deleted, or in another campaign) puts the map at the
 * root. If parents loop (A's parent is B and B's parent is A), the loop is
 * broken at its first map by title, which moves to the root; the others keep
 * their parents. So every map appears exactly once.
 */
export function buildMapTree(maps: readonly CampaignMap[], parentOf: (mapId: string) => string | undefined): MapTree {
  const sorted = [...maps].sort(compareByTitle);
  const mapsById = new Map(sorted.map((map) => [map.id, map]));

  const parentIds = new Map<string, string | undefined>();
  for (const map of sorted) {
    const parentId = parentOf(map.id);
    parentIds.set(map.id, parentId !== undefined && mapsById.has(parentId) ? parentId : undefined);
  }

  for (const map of sorted) {
    const loop = loopFrom(map.id, parentIds);
    if (loop) {
      const first = loop.map((id) => mapsById.get(id)!).sort(compareByTitle)[0]!;
      parentIds.set(first.id, undefined);
    }
  }

  const nodes = new Map(sorted.map((map) => [map.id, { map, children: [] } as MapTreeNode]));
  const roots: MapTreeNode[] = [];
  // `sorted` is in title order, so every children list is too.
  for (const map of sorted) {
    const node = nodes.get(map.id)!;
    const parentId = parentIds.get(map.id);
    if (parentId === undefined) roots.push(node);
    else nodes.get(parentId)!.children.push(node);
  }
  return { roots, parentIds };
}

/** The ids in the loop reached by following parents from `mapId`, or undefined if the chain ends. */
function loopFrom(mapId: string, parentIds: ReadonlyMap<string, string | undefined>): string[] | undefined {
  const path: string[] = [];
  let current: string | undefined = mapId;
  while (current !== undefined && !path.includes(current)) {
    path.push(current);
    current = parentIds.get(current);
  }
  return current === undefined ? undefined : path.slice(path.indexOf(current));
}

/** The ids of the maps above `mapId` in the tree, outermost first. Empty for a root or an unknown map. */
export function treeAncestorIds(tree: MapTree, mapId: string): string[] {
  const ancestors: string[] = [];
  let current = tree.parentIds.get(mapId);
  while (current !== undefined) {
    ancestors.unshift(current);
    current = tree.parentIds.get(current);
  }
  return ancestors;
}

/** Reads the stored list of expanded map ids; anything unreadable counts as none. */
export function parseExpandedMapIds(stored: string | undefined): Set<string> {
  try {
    const value: unknown = JSON.parse(stored ?? '[]');
    return new Set(Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

/** The stored form of the expanded map ids, sorted so the same set is always stored the same way. */
export function serializeExpandedMapIds(ids: ReadonlySet<string>): string {
  return JSON.stringify([...ids].sort());
}
