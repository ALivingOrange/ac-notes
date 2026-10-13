import { describe, expect, it } from 'vitest';
import { createCampaign } from './campaigns';
import { createMap } from './maps';
import { createPin, deletePin, getPin, listPinsForMap, updatePin } from './pins';

async function makeMap() {
  const campaign = await createCampaign('Faerûn');
  return createMap({ campaignId: campaign.id, title: 'Sword Coast', image: new Blob(['map']) });
}

describe('pins repository', () => {
  it('creates, updates, lists, and deletes pins', async () => {
    const map = await makeMap();
    const pin = await createPin({
      mapId: map.id,
      x: 25,
      y: 75.5,
      target: { kind: 'note', id: 'neverwinter' },
      label: 'Neverwinter',
    });
    const other = await createPin({ mapId: map.id, x: 0, y: 100, target: { kind: 'url', url: 'https://example.com' } });

    expect(await getPin(pin.id)).toEqual(pin);
    expect(other).not.toHaveProperty('label');

    const moved = await updatePin(pin.id, { x: 30, label: undefined });
    expect(moved).toEqual({ id: pin.id, mapId: map.id, x: 30, y: 75.5, target: { kind: 'note', id: 'neverwinter' } });
    expect(await getPin(pin.id)).toEqual(moved);

    expect(await listPinsForMap(map.id)).toHaveLength(2);
    await deletePin(other.id);
    expect(await listPinsForMap(map.id)).toEqual([moved]);
  });

  it('rejects coordinates that are not percentages', async () => {
    const map = await makeMap();
    const target = { kind: 'note', id: 'somewhere' } as const;

    // 150 looks like a pixel value passed by mistake.
    await expect(createPin({ mapId: map.id, x: 150, y: 20, target })).rejects.toThrow(RangeError);
    await expect(createPin({ mapId: map.id, x: Number.NaN, y: 20, target })).rejects.toThrow(RangeError);

    const pin = await createPin({ mapId: map.id, x: 10, y: 20, target });
    await expect(updatePin(pin.id, { y: -1 })).rejects.toThrow(RangeError);
    expect(await getPin(pin.id)).toEqual(pin);
  });

  it('refuses to create a pin on a map that does not exist', async () => {
    await expect(createPin({ mapId: 'missing', x: 1, y: 1, target: { kind: 'map', id: 'x' } })).rejects.toThrow(
      'Map not found',
    );
  });
});
