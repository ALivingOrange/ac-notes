import { describe, expect, it } from 'vitest';
import { readCampaignBackup, type CampaignBackup } from '../db/backup';
import { encryptBackup } from '../db/backupEncryption';
import { createCampaign } from '../db/campaigns';
import { addNoteImage } from '../db/images';
import { createMap } from '../db/maps';
import { createNote, updateNote } from '../db/notes';
import { createPin } from '../db/pins';
import { backupRoom, encryptedTextLength, estimateBackupSize, estimateStoredBytes } from './backupSize';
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
      body: `Line one\nLine two 🐉\n![Portrait](image:${await addNoteImage(campaign.id, new Blob(['portrait bytes'], { type: 'image/png' }))})`,
    });
    await createPin({ mapId: map.id, x: 10, y: 20, target: { kind: 'note', id: npc.id }, label: 'Lair' });
    await createPin({ mapId: map.id, x: 30, y: 40, target: { kind: 'url', url: 'https://example.com' } });
    const backup = await readCampaignBackup(campaign.id, new Date(0));
    // The map's image and the note's portrait both count.
    expect(backup.images).toHaveLength(2);

    const encrypted = await encryptBackup(backup, await dataKey());
    expect(estimateStoredBytes(backup)).toBe(await serverCount(encrypted));
    // The records quota counts the same JSON without the images.
    expect(estimateBackupSize(backup).recordBytes).toBe(await serverCount({ ...encrypted, images: [] }));
  });
});

/** A backup of `bytes`, with no records to speak of. */
function size(bytes: number) {
  return { bytes, recordBytes: 0 };
}

describe('backupRoom', () => {
  const account = { usedBytes: 12 * MB, quotaBytes: 40 * MB };

  it('adds the campaign to what is used', () => {
    expect(backupRoom(size(3 * MB), account, 0)).toEqual({
      usedAfter: 15 * MB,
      freeBytes: 28 * MB,
      fits: true,
      tooMuchText: false,
    });
  });

  it('frees the online copy the backup replaces', () => {
    expect(backupRoom(size(30 * MB), account, 5 * MB)).toEqual({
      usedAfter: 37 * MB,
      freeBytes: 33 * MB,
      fits: true,
      tooMuchText: false,
    });
    expect(backupRoom(size(30 * MB), account, 0).fits).toBe(false);
  });

  it('assumes the best case when the online copy’s size is unknown', () => {
    expect(backupRoom(size(30 * MB), account)).toEqual({
      usedAfter: 30 * MB,
      freeBytes: 40 * MB,
      fits: true,
      tooMuchText: false,
    });
    expect(backupRoom(size(41 * MB), account).fits).toBe(false);
  });

  it('leaves a backup that is only just over the quota to the server', () => {
    expect(backupRoom(size(28.2 * MB), account, 0).fits).toBe(true);
    expect(backupRoom(size(29 * MB), account, 0).fits).toBe(false);
  });
});

describe('backupRoom with the records quota', () => {
  // 30 MB used, 4 MB of it records; quotas of 40 MB and 10 MB of records.
  const account = { usedBytes: 30 * MB, quotaBytes: 40 * MB, usedRecordBytes: 4 * MB, recordsQuotaBytes: 10 * MB };

  it('fits when the records fit too', () => {
    expect(backupRoom({ bytes: 8 * MB, recordBytes: 5 * MB }, account, 0)).toEqual({
      usedAfter: 38 * MB,
      freeBytes: 10 * MB,
      fits: true,
      tooMuchText: false,
      freeRecordBytes: 6 * MB,
    });
  });

  it('refuses up front when the records clearly won’t fit, even with room overall', () => {
    const room = backupRoom({ bytes: 8 * MB, recordBytes: 7 * MB }, account, 0);
    expect(room.tooMuchText).toBe(true);
    expect(room.fits).toBe(false);
    expect(room.freeRecordBytes).toBe(6 * MB);
  });

  it('frees the replaced copy’s records, assuming the best case for how much of it was records', () => {
    // The 3 MB copy may have been all records, so up to 9 MB of records is free.
    expect(backupRoom({ bytes: 8 * MB, recordBytes: 9 * MB }, account, 3 * MB).tooMuchText).toBe(false);
    expect(backupRoom({ bytes: 8 * MB, recordBytes: 9.5 * MB }, account, 3 * MB).tooMuchText).toBe(true);
    // Unknown copy: every record byte in use may be it.
    expect(backupRoom({ bytes: 8 * MB, recordBytes: 10 * MB }, account).freeRecordBytes).toBe(10 * MB);
  });

  it('leaves records only just over the quota to the server', () => {
    expect(backupRoom({ bytes: 8 * MB, recordBytes: 6.1 * MB }, account, 0).tooMuchText).toBe(false);
  });

  it('copes with an older server that doesn’t report the records quota', () => {
    const older = { usedBytes: 30 * MB, quotaBytes: 40 * MB };
    const room = backupRoom({ bytes: 8 * MB, recordBytes: 8 * MB }, older, 0);
    expect(room).toEqual({ usedAfter: 38 * MB, freeBytes: 10 * MB, fits: true, tooMuchText: false });
  });
});
