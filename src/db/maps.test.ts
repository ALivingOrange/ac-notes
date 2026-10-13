import { describe, expect, it } from 'vitest';
import { createCampaign } from './campaigns';
import { getOutgoingLinks, setLinksForSource } from './linkIndex';
import { createMap, deleteMap, getMap, getMapImage, listMaps, updateMap } from './maps';
import { createPin, listPinsForMap } from './pins';
import { db } from './schema';

describe('maps repository', () => {
  it('stores the image blob with the map and lists maps by campaign', async () => {
    const campaign = await createCampaign('Faerûn');
    const image = new Blob(['not really a png'], { type: 'image/png' });
    const world = await createMap({ campaignId: campaign.id, title: 'World', image });
    const city = await createMap({
      campaignId: campaign.id,
      title: 'city of Waterdeep',
      image: new Blob(['city']),
      primaryParentMapId: world.id,
    });

    expect(await getMap(world.id)).toEqual(world);
    expect(world).not.toHaveProperty('primaryParentMapId');
    expect(city.primaryParentMapId).toBe(world.id);

    const storedImage = await getMapImage(world.id);
    expect(storedImage?.type).toBe('image/png');
    expect(await storedImage?.text()).toBe('not really a png');

    expect((await listMaps(campaign.id)).map((map) => map.title)).toEqual(['city of Waterdeep', 'World']);
  });

  it('renames a map, clears its parent, and refuses to make a map its own parent', async () => {
    const campaign = await createCampaign('Faerûn');
    const world = await createMap({ campaignId: campaign.id, title: 'World', image: new Blob(['w']) });
    const city = await createMap({
      campaignId: campaign.id,
      title: 'City',
      image: new Blob(['c']),
      primaryParentMapId: world.id,
    });

    const updated = await updateMap(city.id, { title: 'Waterdeep', primaryParentMapId: undefined });
    expect(updated.title).toBe('Waterdeep');
    expect(updated).not.toHaveProperty('primaryParentMapId');
    expect(await getMap(city.id)).toEqual(updated);

    await expect(updateMap(city.id, { primaryParentMapId: city.id })).rejects.toThrow('own parent');
  });

  it('deleting a map removes its image, pins, and pin links, but nothing that belongs to other maps', async () => {
    const campaign = await createCampaign('Faerûn');
    const world = await createMap({ campaignId: campaign.id, title: 'World', image: new Blob(['w']) });
    const city = await createMap({
      campaignId: campaign.id,
      title: 'City',
      image: new Blob(['c']),
      primaryParentMapId: world.id,
    });
    await createPin({ mapId: world.id, x: 40, y: 60, target: { kind: 'map', id: city.id } });
    const pinToWorld = await createPin({ mapId: city.id, x: 5, y: 5, target: { kind: 'map', id: world.id } });
    await setLinksForSource('map', world.id, [{ targetKind: 'map', targetId: city.id, via: 'pin' }]);

    await deleteMap(world.id);

    expect(await getMap(world.id)).toBeUndefined();
    expect(await db.images.get(world.imageBlobId)).toBeUndefined();
    expect(await listPinsForMap(world.id)).toEqual([]);
    expect(await getOutgoingLinks('map', world.id)).toEqual([]);
    // The city's pin and parent reference now dangle; Phase 3 renders/falls back.
    expect(await listPinsForMap(city.id)).toEqual([pinToWorld]);
    expect((await getMap(city.id))?.primaryParentMapId).toBe(world.id);
    expect(await getMapImage(city.id)).toBeDefined();
  });
});
