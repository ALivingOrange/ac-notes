// The IndexedDB database (through Dexie): its tables and their indexes. Only
// the repository layer in src/db/ (and tests) use it; everything else goes
// through the functions there. The records' types are in schema.ts.

import Dexie, { type Table } from 'dexie';
import type {
  Campaign,
  CampaignImage,
  CampaignMap,
  LinkIndexEntry,
  LinkIndexKey,
  Note,
  Pin,
  StoredDataKey,
} from './schema';

export class AppDB extends Dexie {
  declare campaigns: Table<Campaign, string>;
  declare notes: Table<Note, string>;
  declare maps: Table<CampaignMap, string>;
  declare pins: Table<Pin, string>;
  declare images: Table<CampaignImage, string>;
  declare linkIndex: Table<LinkIndexEntry, LinkIndexKey>;
  declare dataKeys: Table<StoredDataKey, string>;

  /** `name` is only changed by tests that need a separate database. */
  constructor(name = 'ac-notes') {
    super(name);
    this.version(1).stores({
      campaigns: 'id',
      notes: 'id, campaignId, [campaignId+template], updatedAt',
      maps: 'id, campaignId, primaryParentMapId',
      pins: 'id, mapId',
      images: 'id',
      // The primary key is made of every column, so the same link can only be
      // stored once, and rebuilding the index from scratch produces exactly the
      // same rows as incremental updates.
      linkIndex:
        '[sourceKind+sourceId+via+targetKind+targetId], [sourceKind+sourceId], [targetKind+targetId]',
    });
    // Version 2 adds favorites and recents to campaigns (not indexed, so the
    // stores stay the same). Existing campaigns start with empty lists.
    this.version(2)
      .stores({})
      .upgrade((tx) =>
        tx
          .table<Campaign, string>('campaigns')
          .toCollection()
          .modify((campaign) => {
            campaign.favoriteNoteIds ??= [];
            campaign.recentNoteIds ??= [];
          }),
      );
    // Version 3 adds the key that opens online backups in this browser (dataKeyStore.ts).
    this.version(3).stores({ dataKeys: 'id' });
    // Version 4 gives each image the campaign it belongs to, so notes can hold
    // images too. Until then every image was a map's, so it takes that map's
    // campaign, and counts as added now; an image no map used could never be
    // shown or exported, and goes.
    this.version(4)
      .stores({ images: 'id, campaignId' })
      .upgrade(async (tx) => {
        const now = Date.now();
        const maps = await tx.table<CampaignMap, string>('maps').toArray();
        const campaignOf = new Map(maps.map((map) => [map.imageBlobId, map.campaignId]));
        await tx
          .table<CampaignImage, string>('images')
          .toCollection()
          .modify((image, ref) => {
            const campaignId = campaignOf.get(image.id);
            if (campaignId === undefined) delete (ref as { value?: unknown }).value;
            else {
              image.campaignId = campaignId;
              image.addedAt = now;
            }
          });
      });
  }
}

export const db = new AppDB();
