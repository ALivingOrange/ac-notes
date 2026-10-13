// Map repository. A map owns its image and the pins placed on it.

import { deleteLinksForSource } from './linkIndex';
import { db, newId, type CampaignMap } from './schema';

export interface NewMap {
  campaignId: string;
  title: string;
  image: Blob;
  primaryParentMapId?: string;
}

/** The parts of a map a user can edit. Set primaryParentMapId to undefined to clear it. */
export type MapChanges = Partial<Pick<CampaignMap, 'title' | 'primaryParentMapId'>>;

export async function createMap(input: NewMap): Promise<CampaignMap> {
  const now = Date.now();
  const map: CampaignMap = {
    id: newId(),
    campaignId: input.campaignId,
    title: input.title,
    imageBlobId: newId(),
    createdAt: now,
    updatedAt: now,
  };
  if (input.primaryParentMapId !== undefined) {
    map.primaryParentMapId = input.primaryParentMapId;
  }

  await db.transaction('rw', db.maps, db.images, async () => {
    await db.images.add({ id: map.imageBlobId, blob: input.image });
    await db.maps.add(map);
  });
  return map;
}

export function getMap(id: string): Promise<CampaignMap | undefined> {
  return db.maps.get(id);
}

/** All maps in a campaign, sorted by title (case-insensitive). */
export async function listMaps(campaignId: string): Promise<CampaignMap[]> {
  const maps = await db.maps.where('campaignId').equals(campaignId).toArray();
  return maps.sort(
    (a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id),
  );
}

export async function updateMap(id: string, changes: MapChanges): Promise<CampaignMap> {
  if (changes.primaryParentMapId === id) {
    throw new Error('A map cannot be its own parent');
  }

  return db.transaction('rw', db.maps, async () => {
    const existing = await db.maps.get(id);
    if (!existing) throw new Error(`Map not found: ${id}`);
    const updated: CampaignMap = { ...existing, ...changes, updatedAt: Date.now() };
    if (updated.primaryParentMapId === undefined) {
      delete updated.primaryParentMapId;
    }
    await db.maps.put(updated);
    return updated;
  });
}

/** The map's image, or undefined if the map (or its image) doesn't exist. */
export async function getMapImage(mapId: string): Promise<Blob | undefined> {
  const map = await db.maps.get(mapId);
  if (!map) return undefined;
  const image = await db.images.get(map.imageBlobId);
  return image?.blob;
}

/**
 * Deletes the map along with its image, its own pins, and the links those pins
 * made. Pins on other maps, links from notes, and child maps' primaryParentMapId
 * are left alone and render as broken (or fall back) instead.
 */
export async function deleteMap(id: string): Promise<void> {
  await db.transaction('rw', db.maps, db.images, db.pins, db.linkIndex, async () => {
    const map = await db.maps.get(id);
    if (!map) return;
    await db.pins.where('mapId').equals(id).delete();
    await db.images.delete(map.imageBlobId);
    await deleteLinksForSource('map', id);
    await db.maps.delete(id);
  });
}
