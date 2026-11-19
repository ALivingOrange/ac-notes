import { describe, expect, it } from 'vitest';
import { createCampaign } from './campaigns';
import { db } from './database';
import { getAllLinks, getOutgoingLinks, rebuildLinkIndex } from './linkIndex';
import {
  createChildMap,
  createMap,
  deleteMap,
  getMap,
  getMapContext,
  getMapImage,
  listMaps,
  replaceMapImage,
  updateMap,
} from './maps';
import { createNote, getNote, startNewSession } from './notes';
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

  describe('createChildMap', () => {
    async function setup() {
      const campaign = await createCampaign('Faerûn');
      const parent = await createMap({ campaignId: campaign.id, title: 'World', image: new Blob(['w']) });
      const note = await createNote({ campaignId: campaign.id, title: 'Durnan', template: 'npc' });
      await createPin({ mapId: parent.id, x: 10, y: 10, target: { kind: 'note', id: note.id } });
      return { campaign, parent, note };
    }

    it('stores the map, the pin to it, and the copied pins together', async () => {
      const { campaign, parent, note } = await setup();
      const image = new Blob(['crop'], { type: 'image/png' });
      const child = await createChildMap({
        parentMapId: parent.id,
        title: 'Coast',
        image,
        pin: { x: 30, y: 40 },
        pins: [
          { x: 5, y: 6, target: { kind: 'note', id: note.id }, label: 'Inn', ignoreScrollZoom: true },
          { x: 70, y: 80, target: { kind: 'url', url: 'https://example.com' } },
        ],
      });

      expect(await getMap(child.id)).toEqual(child);
      expect(child.campaignId).toBe(campaign.id);
      expect(child).not.toHaveProperty('primaryParentMapId');
      expect(await (await getMapImage(child.id))?.text()).toBe('crop');

      const parentPins = await listPinsForMap(parent.id);
      const toChild = parentPins.filter((pin) => pin.target.kind === 'map' && pin.target.id === child.id);
      expect(toChild).toHaveLength(1);
      expect(toChild[0]).toMatchObject({ x: 30, y: 40 });
      expect(toChild[0]).not.toHaveProperty('label');

      const copies = (await listPinsForMap(child.id)).sort((a, b) => a.x - b.x);
      expect(copies).toHaveLength(2);
      expect(copies[0]).toMatchObject({
        x: 5,
        y: 6,
        target: { kind: 'note', id: note.id },
        label: 'Inn',
        ignoreScrollZoom: true,
      });
      expect(copies[1]).toMatchObject({ x: 70, y: 80, target: { kind: 'url', url: 'https://example.com' } });
      expect(copies[1]).not.toHaveProperty('label');
      expect(copies[1]).not.toHaveProperty('ignoreScrollZoom');
      expect(new Set([...parentPins, ...copies].map((pin) => pin.id)).size).toBe(4);

      const context = await getMapContext(child.id);
      expect(context?.ancestors.map((m) => m.id)).toEqual([parent.id]);
      expect(context?.parentPin).toEqual(toChild[0]);
    });

    it('keeps the LinkIndex equal to a rebuild', async () => {
      const { parent, note } = await setup();
      await createChildMap({
        parentMapId: parent.id,
        title: 'Coast',
        image: new Blob(['crop']),
        pin: { x: 30, y: 40 },
        pins: [{ x: 5, y: 6, target: { kind: 'note', id: note.id } }],
      });

      const incremental = await db.linkIndex.toArray();
      expect(incremental.length).toBeGreaterThan(0);
      await rebuildLinkIndex();
      expect(await db.linkIndex.toArray()).toEqual(incremental);
    });

    it('stores nothing when the parent is missing', async () => {
      await expect(
        createChildMap({ parentMapId: 'missing', title: 'X', image: new Blob(['x']), pin: { x: 1, y: 1 }, pins: [] }),
      ).rejects.toThrow('Map not found: missing');
      expect([await db.maps.count(), await db.images.count(), await db.pins.count()]).toEqual([0, 0, 0]);
    });

    it('stores nothing when a copied pin is outside 0-100', async () => {
      const { parent } = await setup();
      const before = [await db.maps.count(), await db.images.count(), await db.pins.count()];
      await expect(
        createChildMap({
          parentMapId: parent.id,
          title: 'X',
          image: new Blob(['x']),
          pin: { x: 1, y: 1 },
          pins: [{ x: 101, y: 5, target: { kind: 'url', url: 'https://example.com' } }],
        }),
      ).rejects.toThrow(RangeError);
      expect([await db.maps.count(), await db.images.count(), await db.pins.count()]).toEqual(before);
    });
  });
  describe('session log', () => {
    it('logs a created map in the active session only', async () => {
      const campaign = await createCampaign('Faerûn');
      const idle = await createNote({ campaignId: campaign.id, title: 'Idle', template: 'blank' });
      await createMap({ campaignId: campaign.id, title: 'Before', image: new Blob(['b']) });
      expect((await getNote(idle.id))!.body).toBe('');

      const session = await startNewSession(campaign.id, 'Session 0');
      const world = await createMap({ campaignId: campaign.id, title: 'World', image: new Blob(['w']) });
      expect((await getNote(session.id))!.body).toBe(`- [[map:${world.id}]] created`);
      expect((await getNote(idle.id))!.body).toBe('');
    });

    it('logs a child map too and keeps the link index in step', async () => {
      const campaign = await createCampaign('Faerûn');
      const session = await startNewSession(campaign.id, 'Session 0');
      const parent = await createMap({ campaignId: campaign.id, title: 'World', image: new Blob(['w']) });
      const child = await createChildMap({
        parentMapId: parent.id,
        title: 'Coast',
        image: new Blob(['c']),
        pin: { x: 30, y: 40 },
        pins: [],
      });
      const body = (await getNote(session.id))!.body;
      expect(body).toBe(`- [[map:${parent.id}]] created\n- [[map:${child.id}]] created`);

      const incremental = await getAllLinks();
      await rebuildLinkIndex();
      expect(await getAllLinks()).toEqual(incremental);
    });
  });
});
