import { describe, expect, it } from 'vitest';
import { createCampaign } from './campaigns';
import { db } from './database';
import { getOutgoingLinks } from './linkIndex';
import { createMap, deleteMap, getMap, getMapContext, getMapImage, listMaps, replaceMapImage, updateMap } from './maps';
import { createPin, deletePin, listPinsForMap } from './pins';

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

  it('replaces a map image in place, keeping the map and its pins', async () => {
    const campaign = await createCampaign('Faerûn');
    const map = await createMap({ campaignId: campaign.id, title: 'Sketch', image: new Blob(['first']) });
    const pin = await createPin({ mapId: map.id, x: 40, y: 60, target: { kind: 'url', url: 'https://example.com' } });

    await replaceMapImage(map.id, new Blob(['second'], { type: 'image/svg+xml' }));

    expect(await (await getMapImage(map.id))?.text()).toBe('second');
    expect((await getMap(map.id))?.imageBlobId).toBe(map.imageBlobId);
    expect(await db.images.count()).toBe(1);
    expect(await listPinsForMap(map.id)).toEqual([pin]);
    await expect(replaceMapImage('missing', new Blob(['x']))).rejects.toThrow('Map not found');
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

    await deleteMap(world.id);

    expect(await getMap(world.id)).toBeUndefined();
    expect(await db.images.get(world.imageBlobId)).toBeUndefined();
    expect(await listPinsForMap(world.id)).toEqual([]);
    expect(await getOutgoingLinks('map', world.id)).toEqual([]);
    // The city's pin and parent reference now dangle; the viewer shows them as broken or falls back.
    expect(await listPinsForMap(city.id)).toEqual([pinToWorld]);
    expect((await getMap(city.id))?.primaryParentMapId).toBe(world.id);
    expect(await getMapImage(city.id)).toBeDefined();
  });

  it('finds the breadcrumb path and the parent pin, live from pins and primary parents', async () => {
    const campaign = await createCampaign('Faerûn');
    const make = (title: string, primaryParentMapId?: string) =>
      createMap({ campaignId: campaign.id, title, image: new Blob([title]), primaryParentMapId });
    const world = await make('World');
    const coast = await make('Sword Coast');
    const city = await make('Waterdeep', coast.id);

    // No pins yet: the city knows its primary parent, the coast has no parent.
    expect((await getMapContext(city.id))?.ancestors.map((m) => m.title)).toEqual(['Sword Coast']);
    expect(await getMapContext(coast.id)).toEqual({ ancestors: [] });

    // Pinning the coast on the world map makes the world its parent.
    const coastPin = await createPin({ mapId: world.id, x: 20, y: 30, target: { kind: 'map', id: coast.id } });
    const context = await getMapContext(city.id);
    expect(context?.ancestors.map((m) => m.title)).toEqual(['World', 'Sword Coast']);
    // The coast has no pin to the city; only the primary parent links them.
    expect(context?.parentPin).toBeUndefined();
    expect((await getMapContext(coast.id))?.parentPin).toEqual(coastPin);

    await deletePin(coastPin.id);
    expect((await getMapContext(coast.id))?.ancestors).toEqual([]);
    expect(await getMapContext('missing')).toBeUndefined();
  });
});
