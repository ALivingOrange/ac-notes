import { describe, expect, it } from 'vitest';
import { createCampaign } from './campaigns';
import { getAllLinks, getBacklinks, getOutgoingLinks, rebuildLinkIndex } from './linkIndex';
import { createMap } from './maps';
import { createPin, deletePin, getPin, listPinsForMap, listPinsTo, restorePin, retargetPins, updatePin } from './pins';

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

    expect(await updatePin(pin.id, { ignoreScrollZoom: true })).toEqual({ ...moved, ignoreScrollZoom: true });
    expect(await updatePin(pin.id, { ignoreScrollZoom: undefined })).toEqual(moved);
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

  it("keeps the map's pin links in the LinkIndex up to date", async () => {
    const map = await makeMap();
    const links = async () =>
      (await getOutgoingLinks('map', map.id)).map((link) => `${link.targetKind}:${link.targetId}:${link.via}`);

    const pin = await createPin({ mapId: map.id, x: 10, y: 10, target: { kind: 'note', id: 'neverwinter' } });
    await createPin({ mapId: map.id, x: 20, y: 20, target: { kind: 'note', id: 'neverwinter' } });
    await createPin({ mapId: map.id, x: 30, y: 30, target: { kind: 'url', url: 'https://example.com' } });
    expect(await links()).toEqual(['note:neverwinter:pin']);
    expect(await getBacklinks('note', 'neverwinter')).toHaveLength(1);

    await updatePin(pin.id, { target: { kind: 'map', id: 'luskan-map' } });
    expect(await links()).toEqual(['map:luskan-map:pin', 'note:neverwinter:pin']);

    await updatePin(pin.id, { x: 50 }); // moving a pin doesn't change its links
    expect(await links()).toEqual(['map:luskan-map:pin', 'note:neverwinter:pin']);

    await deletePin(pin.id);
    expect(await links()).toEqual(['note:neverwinter:pin']);
  });

  it('restores a deleted pin with the same id, fields, and links (undo)', async () => {
    const map = await makeMap();
    const pin = await createPin({
      mapId: map.id,
      x: 12.5,
      y: 40,
      target: { kind: 'note', id: 'neverwinter' },
      label: 'Neverwinter',
    });
    const quiet = await updatePin(pin.id, { ignoreScrollZoom: true });
    await createPin({ mapId: map.id, x: 60, y: 60, target: { kind: 'map', id: 'luskan-map' } });
    const before = await getAllLinks();

    const deleted = await deletePin(pin.id);
    expect(deleted).toEqual(quiet);
    expect(await getBacklinks('note', 'neverwinter')).toEqual([]);
    expect(await deletePin(pin.id)).toBeUndefined();

    await restorePin(quiet);
    expect(await getPin(pin.id)).toEqual(quiet);
    expect(await getBacklinks('note', 'neverwinter')).toHaveLength(1);
    const restored = await getAllLinks();
    expect(restored).toEqual(before);
    await rebuildLinkIndex();
    expect(await getAllLinks()).toEqual(restored);
  });

  it('refuses to restore a pin whose map is gone', async () => {
    const pin = { id: 'p1', mapId: 'missing', x: 1, y: 1, target: { kind: 'note', id: 'x' } } as const;
    await expect(restorePin(pin)).rejects.toThrow('Map not found');
    expect(await getPin('p1')).toBeUndefined();
  });

  it('lists the pins pointing at a record, grouped by map and sorted by title', async () => {
    const campaign = await createCampaign('Faerûn');
    const coast = await createMap({ campaignId: campaign.id, title: 'Sword Coast', image: new Blob(['a']) });
    const north = await createMap({ campaignId: campaign.id, title: 'Savage Frontier', image: new Blob(['b']) });
    const target = { kind: 'note', id: 'waterdeep' } as const;
    const first = await createPin({ mapId: coast.id, x: 10, y: 10, target });
    const second = await createPin({ mapId: coast.id, x: 20, y: 20, target });
    const onNorth = await createPin({ mapId: north.id, x: 30, y: 30, target });
    await createPin({ mapId: north.id, x: 40, y: 40, target: { kind: 'note', id: 'luskan' } });
    await createPin({ mapId: north.id, x: 50, y: 50, target: { kind: 'map', id: 'waterdeep' } });

    const groups = await listPinsTo(target);
    expect(groups.map((group) => group.map.id)).toEqual([north.id, coast.id]);
    expect(groups[0]?.pins).toEqual([onNorth]);
    expect(groups[1]?.pins.map((pin) => pin.id).sort()).toEqual([first.id, second.id].sort());
    expect(await listPinsTo({ kind: 'note', id: 'nowhere' })).toEqual([]);
  });

  it('retargets pins in place and keeps the LinkIndex derivable', async () => {
    const map = await makeMap();
    const pin = await createPin({
      mapId: map.id,
      x: 10,
      y: 20,
      target: { kind: 'note', id: 'waterdeep' },
      label: 'City',
    });
    const kept = await createPin({ mapId: map.id, x: 30, y: 40, target: { kind: 'note', id: 'waterdeep' } });

    await retargetPins([pin.id, 'missing'], { kind: 'map', id: 'waterdeep-map' });
    expect(await getPin(pin.id)).toEqual({ ...pin, target: { kind: 'map', id: 'waterdeep-map' } });
    expect(await getPin(kept.id)).toEqual(kept);

    const incremental = await getAllLinks();
    expect(incremental.map((link) => `${link.targetKind}:${link.targetId}`).sort()).toEqual([
      'map:waterdeep-map',
      'note:waterdeep',
    ]);
    await rebuildLinkIndex();
    expect(await getAllLinks()).toEqual(incremental);
  });
});
