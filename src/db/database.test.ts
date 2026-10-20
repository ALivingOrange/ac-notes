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
});
