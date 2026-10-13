// Which map is "above" another one, for zooming out and for breadcrumbs.
// Everything here is deterministic: the same maps and pins always give the
// same parent, whatever order they are passed in.

import type { CampaignMap, LinkIndexEntry, Pin } from '../db/schema';

/** Orders maps by title (case-insensitive), then by id so ties are stable. */
export function compareMaps(a: CampaignMap, b: CampaignMap): number {
  return a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id);
}

/**
 * The map to zoom out to from `map`:
 * 1. its primaryParentMapId, if that map still exists;
 * 2. otherwise the first map (by title) with a pin pointing at `map`;
 * 3. otherwise none.
 * `pinParentIds` are the ids of maps with a pin pointing at `map`, in any
 * order and possibly repeated. A map never counts as its own parent.
 */
export function resolveParentMapId(
  map: CampaignMap,
  mapsById: ReadonlyMap<string, CampaignMap>,
  pinParentIds: readonly string[],
): string | undefined {
  const primary = map.primaryParentMapId;
  if (primary !== undefined && primary !== map.id && mapsById.has(primary)) return primary;

  const candidates = pinParentIds.flatMap((id) => (id === map.id ? [] : (mapsById.get(id) ?? [])));
  return candidates.sort(compareMaps)[0]?.id;
}

/**
 * Builds a parent lookup for a set of maps from the LinkIndex rows that point
 * at them. Only pin links from one map to another count.
 */
export function makeParentLookup(
  maps: readonly CampaignMap[],
  linksToMaps: readonly LinkIndexEntry[],
): (mapId: string) => string | undefined {
  const mapsById = new Map(maps.map((map) => [map.id, map]));
  const pinParents = new Map<string, string[]>();
  for (const link of linksToMaps) {
    if (link.via !== 'pin' || link.sourceKind !== 'map' || link.targetKind !== 'map') continue;
    pinParents.set(link.targetId, [...(pinParents.get(link.targetId) ?? []), link.sourceId]);
  }
  return (mapId) => {
    const map = mapsById.get(mapId);
    return map ? resolveParentMapId(map, mapsById, pinParents.get(mapId) ?? []) : undefined;
  };
}

/**
 * The ids of the maps above `mapId`, outermost first, ending with its direct
 * parent. Stops if parents loop back on themselves (A's parent is B and B's
 * parent is A), so a loop never hangs the breadcrumbs.
 */
export function mapAncestors(mapId: string, parentOf: (mapId: string) => string | undefined): string[] {
  const ancestors: string[] = [];
  const seen = new Set([mapId]);
  let current = parentOf(mapId);
  while (current !== undefined && !seen.has(current)) {
    ancestors.unshift(current);
    seen.add(current);
    current = parentOf(current);
  }
  return ancestors;
}

/**
 * The pin on a parent map that leads to `childMapId`, used to line the parent
 * up behind the child. If several do, the topmost wins (then leftmost, then
 * by id), so the choice doesn't depend on storage order.
 */
export function pinPointingTo(pins: readonly Pin[], childMapId: string): Pin | undefined {
  return pins
    .filter((pin) => pin.target.kind === 'map' && pin.target.id === childMapId)
    .sort((a, b) => a.y - b.y || a.x - b.x || a.id.localeCompare(b.id))[0];
}
