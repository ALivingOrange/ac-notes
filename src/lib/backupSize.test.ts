import { describe, expect, it } from 'vitest';
import { readCampaignBackup, type CampaignBackup } from '../db/backup';
import { encryptBackup } from '../db/backupEncryption';
import { createCampaign } from '../db/campaigns';
import { createMap } from '../db/maps';
import { createNote, updateNote } from '../db/notes';
import { createPin } from '../db/pins';
import { backupRoom, encryptedTextLength, estimateStoredBytes } from './backupSize';
import { createDataKey, deriveRecoverySecrets, encryptText } from './encryption';

const MB = 1024 * 1024;

async function dataKey(): Promise<CryptoKey> {
  const { wrapKey } = await deriveRecoverySecrets('0000-0000-0000-0000-0000-0000-0000-0000');
  return (await createDataKey(wrapKey, wrapKey)).dataKey;
}

/** What the server counts (storedBytes in server/src/backupFormat.ts). */
async function serverCount({ images, ...records }: CampaignBackup): Promise<number> {
  const imageBytes = images.reduce((total, image) => total + image.blob.size, 0);
  return imageBytes + new TextEncoder().encode(JSON.stringify(records)).byteLength;
}

describe('encryptedTextLength', () => {
  it('matches encryptText for empty, short, and non-ASCII text', async () => {
    const key = await dataKey();
    for (const text of ['', 'a', 'ab', 'abc', 'Lady Nightshade', 'Dragon 🐉 lair', 'é'.repeat(100)]) {
      expect(encryptedTextLength(text)).toBe((await encryptText(key, text, 'place')).length);
    }
  });
});

describe('estimateStoredBytes', () => {
  it('matches what the server counts for the encrypted backup', async () => {
    const campaign = await createCampaign('Size test');
    const map = await createMap({
      campaignId: campaign.id,
      title: 'Map',
      image: new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>'], { type: 'image/svg+xml' }),
    });
    const npc = await createNote({ campaignId: campaign.id, title: 'Nightshade', template: 'npc', aliases: ['Widow'] });
    await updateNote(npc.id, {
      fields: { location: { kind: 'map', id: map.id }, status: 'Plotting "treason"' },
      body: 'Line one\nLine two 🐉',
    });
    await createPin({ mapId: map.id, x: 10, y: 20, target: { kind: 'note', id: npc.id }, label: 'Lair' });
    await createPin({ mapId: map.id, x: 30, y: 40, target: { kind: 'url', url: 'https://example.com' } });
    const backup = await readCampaignBackup(campaign.id, new Date(0));

    const encrypted = await encryptBackup(backup, await dataKey());
    expect(estimateStoredBytes(backup)).toBe(await serverCount(encrypted));
  });
});

describe('backupRoom', () => {
  const account = { usedBytes: 12 * MB, quotaBytes: 40 * MB };

  it('adds the campaign to what is used', () => {
    expect(backupRoom(3 * MB, account, 0)).toEqual({ usedAfter: 15 * MB, freeBytes: 28 * MB, fits: true });
  });

  it('frees the online copy the backup replaces', () => {
    expect(backupRoom(30 * MB, account, 5 * MB)).toEqual({ usedAfter: 37 * MB, freeBytes: 33 * MB, fits: true });
    expect(backupRoom(30 * MB, account, 0).fits).toBe(false);
  });

  it('assumes the best case when the online copy’s size is unknown', () => {
    expect(backupRoom(30 * MB, account)).toEqual({ usedAfter: 30 * MB, freeBytes: 40 * MB, fits: true });
    expect(backupRoom(41 * MB, account).fits).toBe(false);
  });

  it('leaves a backup that is only just over the quota to the server', () => {
    expect(backupRoom(28.2 * MB, account, 0).fits).toBe(true);
    expect(backupRoom(29 * MB, account, 0).fits).toBe(false);
  });
});
