// Pin repository. Pin coordinates are percentages (0–100) of the map image,
// never pixels, so pins stay put however large the image is drawn. Every
// write also refreshes the LinkIndex rows of the pin's map, in the same
// transaction (a pin's links come from the map it sits on).

import { refreshPinLinks } from './linkIndex';
import { db, newId, type Pin, type PinTarget } from './schema';

export interface NewPin {
  mapId: string;
  x: number;
  y: number;
  target: PinTarget;
  label?: string;
}

/** The parts of a pin a user can edit. Set label to undefined to clear it. */
export type PinChanges = Partial<Pick<Pin, 'x' | 'y' | 'target' | 'label'>>;

function assertPercentage(name: 'x' | 'y', value: number): void {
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
    await db.pins.put(updated);
    await refreshPinLinks(updated.mapId);
    return updated;
  });
}

export async function deletePin(id: string): Promise<void> {
  await db.transaction('rw', db.pins, db.linkIndex, async () => {
    const pin = await db.pins.get(id);
    if (!pin) return;
    await db.pins.delete(id);
    await refreshPinLinks(pin.mapId);
  });
}
