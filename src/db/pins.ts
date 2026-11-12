// Pin repository. Pin coordinates are percentages (0–100) of the map image,
// never pixels, so pins stay put however large the image is drawn. Every
// write also refreshes the LinkIndex rows of the pin's map, in the same
// transaction (a pin's links come from the map it sits on).

import { compareByTitle } from '../lib/compare';
import { db } from './database';
import { refreshPinLinks } from './linkIndex';
import { isLinkRef, newId, type CampaignMap, type LinkRef, type Pin, type PinTarget } from './schema';

export interface NewPin {
  mapId: string;
  x: number;
  y: number;
  target: PinTarget;
  label?: string;
}

/** The parts of a pin a user can edit. Set label or ignoreScrollZoom to undefined to clear it. */
export type PinChanges = Partial<Pick<Pin, 'x' | 'y' | 'target' | 'label' | 'ignoreScrollZoom'>>;

export function assertPercentage(name: 'x' | 'y', value: number): void {
  if (!Number.isFinite(value) || value < 0 || value > 100) {
    throw new RangeError(`Pin ${name} must be a percentage from 0 to 100, got ${value}`);
  }
}

export async function createPin(input: NewPin): Promise<Pin> {
  assertPercentage('x', input.x);
  assertPercentage('y', input.y);

  const pin: Pin = { id: newId(), mapId: input.mapId, x: input.x, y: input.y, target: input.target };
  if (input.label !== undefined) {
    pin.label = input.label;
  }

  await db.transaction('rw', db.maps, db.pins, db.linkIndex, async () => {
    const map = await db.maps.get(input.mapId);
    if (!map) throw new Error(`Map not found: ${input.mapId}`);
    await db.pins.add(pin);
    await refreshPinLinks(pin.mapId);
  });
  return pin;
}

export function getPin(id: string): Promise<Pin | undefined> {
  return db.pins.get(id);
}

export function listPinsForMap(mapId: string): Promise<Pin[]> {
  return db.pins.where('mapId').equals(mapId).toArray();
}

/** The pins on one map that point at the same record. */
export interface PinsOnMap {
  map: CampaignMap;
  pins: Pin[];
}

/**
 * Every pin that points at the record, grouped by the map it is on, maps
 * sorted by title. The LinkIndex says which maps to look at.
 */
export async function listPinsTo(target: LinkRef): Promise<PinsOnMap[]> {
  return db.transaction('r', db.maps, db.pins, db.linkIndex, async () => {
    const links = await db.linkIndex.where('[targetKind+targetId]').equals([target.kind, target.id]).toArray();
    const mapIds = [...new Set(links.filter((link) => link.via === 'pin').map((link) => link.sourceId))];
    const groups: PinsOnMap[] = [];
    for (const map of await db.maps.bulkGet(mapIds)) {
      if (!map) continue;
      const pins = (await db.pins.where('mapId').equals(map.id).toArray()).filter(
        (pin) => isLinkRef(pin.target) && pin.target.kind === target.kind && pin.target.id === target.id,
      );
      if (pins.length > 0) groups.push({ map, pins });
    }
    return groups.sort((a, b) => compareByTitle(a.map, b.map));
  });
}

/** Points every given pin at `target`, keeping their places and labels. Missing pins are skipped. */
export async function retargetPins(pinIds: readonly string[], target: PinTarget): Promise<void> {
  await db.transaction('rw', db.pins, db.linkIndex, async () => {
    const mapIds = new Set<string>();
    for (const pin of await db.pins.bulkGet([...pinIds])) {
      if (!pin) continue;
      await db.pins.put({ ...pin, target });
      mapIds.add(pin.mapId);
    }
    for (const mapId of mapIds) await refreshPinLinks(mapId);
  });
}

export async function updatePin(id: string, changes: PinChanges): Promise<Pin> {
  return db.transaction('rw', db.pins, db.linkIndex, async () => {
    const existing = await db.pins.get(id);
    if (!existing) throw new Error(`Pin not found: ${id}`);
    const updated: Pin = { ...existing, ...changes };
    assertPercentage('x', updated.x);
    assertPercentage('y', updated.y);
    if (updated.label === undefined) {
      delete updated.label;
    }
    if (updated.ignoreScrollZoom === undefined) {
      delete updated.ignoreScrollZoom;
    }
    await db.pins.put(updated);
    await refreshPinLinks(updated.mapId);
    return updated;
  });
}

/** Deletes the pin and returns it as it was stored (undefined if it was already gone), so it can be restored. */
export async function deletePin(id: string): Promise<Pin | undefined> {
  return db.transaction('rw', db.pins, db.linkIndex, async () => {
    const pin = await db.pins.get(id);
    if (!pin) return undefined;
    await db.pins.delete(id);
    await refreshPinLinks(pin.mapId);
    return pin;
  });
}

/**
 * Puts a deleted pin back exactly as it was: same id, place, target, and
 * label, so the links it made come back too (undo). Fails if its map is gone.
 */
export async function restorePin(pin: Pin): Promise<void> {
  assertPercentage('x', pin.x);
  assertPercentage('y', pin.y);
  await db.transaction('rw', db.maps, db.pins, db.linkIndex, async () => {
    const map = await db.maps.get(pin.mapId);
    if (!map) throw new Error(`Map not found: ${pin.mapId}`);
    await db.pins.put(pin);
    await refreshPinLinks(pin.mapId);
  });
}
