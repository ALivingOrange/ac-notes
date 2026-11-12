import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { AppDB } from './database';

describe('database upgrades', () => {
  it('version 2 gives existing campaigns empty favorites and recents', async () => {
    const name = 'upgrade-test';
    const v1 = new Dexie(name);
    v1.version(1).stores({ campaigns: 'id' });
    await v1.table('campaigns').add({ id: 'c1', name: 'Old campaign' });
    v1.close();

    const upgraded = new AppDB(name);
    expect(await upgraded.campaigns.get('c1')).toEqual({
      id: 'c1',
      name: 'Old campaign',
      favoriteNoteIds: [],
      recentNoteIds: [],
    });
    upgraded.close();
    await Dexie.delete(name);
  });

  it('version 4 gives each map image its map’s campaign and the upgrade time, and drops images no map used', async () => {
    const name = 'upgrade-test-images';
    const v3 = new Dexie(name);
    v3.version(1).stores({ maps: 'id, campaignId, primaryParentMapId', images: 'id' });
    await v3.table('maps').add({ id: 'm1', campaignId: 'c1', title: 'World', imageBlobId: 'i1' });
    await v3.table('images').bulkAdd([
      { id: 'i1', blob: 'map image' },
      { id: 'i2', blob: 'unused' },
    ]);
    v3.close();

    const before = Date.now();
    const upgraded = new AppDB(name);
    const images = await upgraded.images.toArray();
    expect(images).toEqual([{ id: 'i1', campaignId: 'c1', blob: 'map image', addedAt: expect.any(Number) }]);
    expect(images[0]?.addedAt).toBeGreaterThanOrEqual(before);
    expect(await upgraded.images.where('campaignId').equals('c1').count()).toBe(1);
    upgraded.close();
    await Dexie.delete(name);
  });
});
