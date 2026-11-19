// Map repository. A map owns the pins placed on it, and its image unless a note
// body shows that image too.

import Dexie from 'dexie';
import { compareByTitle } from '../lib/compare';
import { appendLogLine, mapCreatedLine } from '../lib/sessionLog';
import { makeParentLookup, mapAncestors, pinPointingTo } from '../lib/mapNavigation';
import { db } from './database';
import { isImageUsed } from './images';
import { deleteLinksForSource, refreshPinLinks } from './linkIndex';
import { logToActiveSession } from './notes';
import { assertPercentage } from './pins';
import { newId, type CampaignMap, type LinkIndexEntry, type Pin } from './schema';

export interface NewMap {
  campaignId: string;
  title: string;
  image: Blob;
  primaryParentMapId?: string;
}

/** The parts of a map a user can edit. Set primaryParentMapId to undefined to clear it. */
export type MapChanges = Partial<Pick<CampaignMap, 'title' | 'primaryParentMapId'>>;

/** Builds a map record and its image row. The caller stores both. */
function buildMap(campaignId: string, title: string, image: Blob, now: number) {
  const map: CampaignMap = {
    id: newId(),
    campaignId,
    title,
    imageBlobId: newId(),
    createdAt: now,
    updatedAt: now,
  };
  return { map, imageRow: { id: map.imageBlobId, campaignId, blob: image, addedAt: now } };
}

export async function createMap(input: NewMap): Promise<CampaignMap> {
  const { map, imageRow } = buildMap(input.campaignId, input.title, input.image, Date.now());
  if (input.primaryParentMapId !== undefined) {
    map.primaryParentMapId = input.primaryParentMapId;
  }

  await db.transaction('rw', db.maps, db.images, db.campaigns, db.notes, db.linkIndex, async () => {
    await db.images.add(imageRow);
    await db.maps.add(map);
    await logToActiveSession(map.campaignId, (body) => appendLogLine(body, mapCreatedLine(map.id)));
  });
  return map;
}

/** A pin to put on a new map: a copy of one on its parent, already placed. */
export type CopiedPin = Pick<Pin, 'x' | 'y' | 'target' | 'label' | 'ignoreScrollZoom'>;

export interface NewChildMap {
  parentMapId: string;
  title: string;
  image: Blob;
  /** Where on the parent the pin to the new map goes, in percentages. */
  pin: { x: number; y: number };
  /** Pins for the new map itself. */
  pins: CopiedPin[];
}

/**
 * Makes a map of part of another: the new map (in the parent's campaign), a pin
 * to it on the parent, and the given pins on it, all or nothing. The new map has
 * no primaryParentMapId: the pin makes the parent its zoom-out target, as for
 * any map pinned from another.
 */
export async function createChildMap(input: NewChildMap): Promise<CampaignMap> {
  assertPercentage('x', input.pin.x);
  assertPercentage('y', input.pin.y);
  for (const pin of input.pins) {
    assertPercentage('x', pin.x);
    assertPercentage('y', pin.y);
  }

  return db.transaction('rw', [db.maps, db.images, db.pins, db.campaigns, db.notes, db.linkIndex], async () => {
    const parent = await db.maps.get(input.parentMapId);
    if (!parent) throw new Error(`Map not found: ${input.parentMapId}`);

    const { map, imageRow } = buildMap(parent.campaignId, input.title, input.image, Date.now());
    await db.images.add(imageRow);
    await db.maps.add(map);
    await logToActiveSession(map.campaignId, (body) => appendLogLine(body, mapCreatedLine(map.id)));

    await db.pins.add({
      id: newId(),
      mapId: parent.id,
      x: input.pin.x,
      y: input.pin.y,
      target: { kind: 'map', id: map.id },
    });
    for (const copied of input.pins) {
      const pin: Pin = { id: newId(), mapId: map.id, x: copied.x, y: copied.y, target: copied.target };
      if (copied.label !== undefined) pin.label = copied.label;
      if (copied.ignoreScrollZoom !== undefined) pin.ignoreScrollZoom = copied.ignoreScrollZoom;
      await db.pins.add(pin);
    }

    await refreshPinLinks(parent.id);
    await refreshPinLinks(map.id);
    return map;
  });
}

export function getMap(id: string): Promise<CampaignMap | undefined> {
  return db.maps.get(id);
}

/** All maps in a campaign, sorted by title (case-insensitive). */
export async function listMaps(campaignId: string): Promise<CampaignMap[]> {
  const maps = await db.maps.where('campaignId').equals(campaignId).toArray();
  return maps.sort(compareByTitle);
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
 * Replaces the map's image, keeping its id, so pins (which are percentages)
 * stay where they are on the new one. Used to save edits to a drawn map.
 */
export async function replaceMapImage(mapId: string, image: Blob): Promise<void> {
  await db.transaction('rw', db.maps, db.images, async () => {
    const map = await db.maps.get(mapId);
    if (!map) throw new Error(`Map not found: ${mapId}`);
    await db.images.put({ id: map.imageBlobId, campaignId: map.campaignId, blob: image, addedAt: Date.now() });
    await db.maps.put({ ...map, updatedAt: Date.now() });
  });
}

/**
 * Deletes the map along with its own pins, the links those pins made, and its
 * image, unless a note body (or another map) still shows that image. Pins on
 * other maps, links from notes, and child maps' primaryParentMapId are left
 * alone and render as broken (or fall back) instead.
 */
export async function deleteMap(id: string): Promise<void> {
  await db.transaction('rw', [db.maps, db.images, db.notes, db.pins, db.linkIndex], async () => {
    const map = await db.maps.get(id);
    if (!map) return;
    await db.pins.where('mapId').equals(id).delete();
    await deleteLinksForSource('map', id);
    await db.maps.delete(id);
    if (!(await isImageUsed(map.campaignId, map.imageBlobId))) await db.images.delete(map.imageBlobId);
  });
}

/**
 * Every LinkIndex row that points at a map (from any campaign), which is what
 * `makeParentLookup` needs to find zoom-out parents.
 */
export function listLinksToMaps(): Promise<LinkIndexEntry[]> {
  return db.linkIndex.where('[targetKind+targetId]').between(['map', Dexie.minKey], ['map', Dexie.maxKey]).toArray();
}

/** Where a map sits among the others, for breadcrumbs and zooming out. */
export interface MapContext {
  /** The maps above this one, outermost first. The last one is the zoom-out target. */
  ancestors: CampaignMap[];
  /** The pin on the zoom-out target that leads to this map, if there is one. */
  parentPin?: Pin;
}

/**
 * The map's ancestors (see `resolveParentMapId` for the rules), or undefined
 * if the map doesn't exist.
 */
export async function getMapContext(mapId: string): Promise<MapContext | undefined> {
  const map = await db.maps.get(mapId);
  if (!map) return undefined;

  const maps = await listMaps(map.campaignId);
  const parentOf = makeParentLookup(maps, await listLinksToMaps());
  const mapsById = new Map(maps.map((m) => [m.id, m]));
  const ancestors = mapAncestors(mapId, parentOf).flatMap((id) => mapsById.get(id) ?? []);

  const parent = ancestors.at(-1);
  const parentPin = parent ? pinPointingTo(await db.pins.where('mapId').equals(parent.id).toArray(), mapId) : undefined;
  return parentPin ? { ancestors, parentPin } : { ancestors };
}
