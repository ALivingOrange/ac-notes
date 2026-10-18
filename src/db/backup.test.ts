import { strToU8, unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { buildNameIndex, toStorage } from '../lib/wikilinks';
import {
  backupFileName,
  backupFromZip,
  BACKUP_FORMAT,
  exportCampaign,
  importCampaign,
  readCampaignBackup,
} from './backup';
import {
  createCampaign,
  deleteCampaign,
  recordRecentNote,
  renameCampaign,
  setActiveSession,
  setFavoriteNote,
} from './campaigns';
import { getAllLinks, rebuildLinkIndex } from './linkIndex';
import { createMap, deleteMap } from './maps';
import { createNote, listNotes, updateNote } from './notes';
import { createPin } from './pins';
import { db, type LinkIndexEntry } from './schema';

/** A small campaign that uses every kind of record and link. */
async function buildCampaign(name: string) {
  const campaign = await createCampaign(name);
  const world = await createMap({
    campaignId: campaign.id,
    title: 'World',
    image: new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>'], { type: 'image/svg+xml' }),
  });
  const city = await createMap({
    campaignId: campaign.id,
    title: 'City',
    image: new Blob([new Uint8Array([137, 80, 78, 71, 0, 255])], { type: 'image/png' }),
    primaryParentMapId: world.id,
  });
  const waterdeep = await createNote({
    campaignId: campaign.id,
    title: 'Waterdeep',
    template: 'location',
    fields: { regionMap: { kind: 'map', id: city.id } },
  });
  const session = await createNote({ campaignId: campaign.id, title: 'Session 1', template: 'session' });
  await setActiveSession(campaign.id, session.id);
  const volo = await createNote({
    campaignId: campaign.id,
    title: 'Volo',
    template: 'npc',
    aliases: ['Volothamp'],
    pinnedOnMapId: city.id,
  });
  const index = buildNameIndex(await listNotes(campaign.id));
  await updateNote(session.id, {
    fields: { date: '2026-10-01' },
    body: toStorage('Met [[Volothamp|the author]] in [[Waterdeep]]. Heard of [[Nobody Yet]].', index),
  });
  await createPin({ mapId: world.id, x: 40, y: 60, target: { kind: 'map', id: city.id }, label: 'The city' });
  await createPin({ mapId: city.id, x: 12.5, y: 99, target: { kind: 'note', id: volo.id } });
  await createPin({ mapId: city.id, x: 0, y: 0, target: { kind: 'url', url: 'https://example.com/' } });
  await setFavoriteNote(campaign.id, waterdeep.id, true);
  await recordRecentNote(campaign.id, volo.id);
  return { campaign, world, city };
}

/** Everything stored for a campaign, including image bytes and the LinkIndex rows its records made. */
async function snapshot(campaignId: string) {
  const backup = await readCampaignBackup(campaignId, new Date(0));
  const sourceIds = new Set([...backup.notes, ...backup.maps].map((record) => record.id));
  const links = (await getAllLinks()).filter((link: LinkIndexEntry) => sourceIds.has(link.sourceId));
  const images = await Promise.all(
    backup.images.map(async (image) => ({
      id: image.id,
      type: image.blob.type,
      bytes: new Uint8Array(await image.blob.arrayBuffer()),
    })),
  );
  return { ...backup, images, links };
}

describe('campaign backups', () => {
  it('export → import round-trips every record, image, and LinkIndex row', async () => {
    const { campaign } = await buildCampaign('Waterdeep');
    const other = await buildCampaign('Another campaign');
    const before = await snapshot(campaign.id);
    const otherBefore = await snapshot(other.campaign.id);
    expect(before.notes).toHaveLength(3);
    expect(before.images).toHaveLength(2);
    expect(before.links.length).toBeGreaterThanOrEqual(6);

    const zip = await exportCampaign(campaign.id);
    await deleteCampaign(campaign.id);
    expect(await db.campaigns.get(campaign.id)).toBeUndefined();
    expect(await db.notes.where('campaignId').equals(campaign.id).count()).toBe(0);

    await importCampaign(backupFromZip(zip));

    expect(await snapshot(campaign.id)).toEqual(before);
    expect(await snapshot(other.campaign.id)).toEqual(otherBefore);
    // The imported LinkIndex is exactly what a full rebuild produces.
    const links = await getAllLinks();
    await rebuildLinkIndex();
    expect(await getAllLinks()).toEqual(links);
  });

  it('importing over the same campaign replaces it as a whole', async () => {
    const { campaign, world } = await buildCampaign('Waterdeep');
    const before = await snapshot(campaign.id);
    const zip = await exportCampaign(campaign.id);

    await renameCampaign(campaign.id, 'Renamed');
    await createNote({ campaignId: campaign.id, title: 'Added after the backup', template: 'npc' });
    await deleteMap(world.id);

    await importCampaign(backupFromZip(zip));

    expect(await snapshot(campaign.id)).toEqual(before);
  });

  it('refuses a backup whose records belong to another campaign, and changes nothing', async () => {
    const { campaign } = await buildCampaign('Waterdeep');
    const zip = await exportCampaign(campaign.id);
    const backup = backupFromZip(zip);
    const [firstNote] = backup.notes;
    if (!firstNote) throw new Error('expected a note');
    // Pretend another campaign already holds a note with the same id.
    const thief = await createCampaign('Thieves');
    await db.notes.put({ ...firstNote, campaignId: thief.id });
    const before = await snapshot(campaign.id);

    await expect(importCampaign(backup)).rejects.toThrow('already belong to another campaign');

    expect(await snapshot(campaign.id)).toEqual(before);
    expect((await db.notes.get(firstNote.id))?.campaignId).toBe(thief.id);
  });

  it('rejects files that are not backups, with a message for the user', async () => {
    const { campaign } = await buildCampaign('Waterdeep');
    const files = unzipSync(await exportCampaign(campaign.id));
    const manifest = JSON.parse(new TextDecoder().decode(files['campaign.json']));
    const withManifest = (changes: object) =>
      zipSync({ ...files, 'campaign.json': strToU8(JSON.stringify({ ...manifest, ...changes })) });

    expect(() => backupFromZip(strToU8('not a zip'))).toThrow('isn’t a zip file');
    expect(() => backupFromZip(zipSync({ 'notes.txt': strToU8('hi') }))).toThrow('has no campaign.json');
    expect(() => backupFromZip(withManifest({ format: 'something-else' }))).toThrow('isn’t an AC Notes backup');
    expect(() => backupFromZip(withManifest({ version: 99 }))).toThrow('newer version');
    expect(manifest.format).toBe(BACKUP_FORMAT);

    const [pin] = manifest.pins;
    expect(() => backupFromZip(withManifest({ pins: [{ ...pin, x: 640 }] }))).toThrow('pins number 1 is not valid');
    const [note] = manifest.notes;
    expect(() => backupFromZip(withManifest({ notes: [{ ...note, template: 'dragon' }] }))).toThrow(
      'notes number 1 is not valid',
    );
    expect(() => backupFromZip(withManifest({ notes: [{ ...note, campaignId: 'elsewhere' }] }))).toThrow(
      'belong to a different campaign',
    );
    const [image] = manifest.images;
    expect(() => backupFromZip(withManifest({ images: [{ ...image, file: 'images/missing.png' }] }))).toThrow(
      'images/missing.png is missing',
    );
  });

  it('writes only the properties the cloud backup server stores', async () => {
    // The server (server/src/backupFormat.ts and migrate.ts) keeps these
    // properties and drops any others. If this test fails, a record gained a
    // property: add it to the server too, or cloud backups will lose it.
    const stored = {
      campaign: ['id', 'name', 'favoriteNoteIds', 'recentNoteIds', 'activeSessionId'],
      note: ['id', 'campaignId', 'title', 'aliases', 'template', 'fields', 'body', 'createdAt', 'updatedAt'],
      map: ['id', 'campaignId', 'title', 'imageBlobId', 'primaryParentMapId', 'createdAt', 'updatedAt'],
      pin: ['id', 'mapId', 'x', 'y', 'target', 'label'],
    };
    const { campaign } = await buildCampaign('Waterdeep');
    const files = unzipSync(await exportCampaign(campaign.id));
    const manifest = JSON.parse(new TextDecoder().decode(files['campaign.json']));
    const extraKeys = (record: object, allowed: string[]) => Object.keys(record).filter((key) => !allowed.includes(key));

    expect(extraKeys(manifest.campaign, stored.campaign)).toEqual([]);
    for (const note of manifest.notes) expect(extraKeys(note, stored.note)).toEqual([]);
    for (const map of manifest.maps) expect(extraKeys(map, stored.map)).toEqual([]);
    for (const pin of manifest.pins) expect(extraKeys(pin, stored.pin)).toEqual([]);
    for (const pin of manifest.pins) expect(extraKeys(pin.target, ['kind', 'id', 'url'])).toEqual([]);
  });

  it('names the file after the campaign and the date', () => {
    const date = new Date(2026, 9, 3);
    expect(backupFileName('Curse of Strahd!', date)).toBe('curse-of-strahd-2026-10-03.zip');
    expect(backupFileName('Faerûn: Tomb of Annihilation', date)).toBe('faerûn-tomb-of-annihilation-2026-10-03.zip');
    expect(backupFileName('???', date)).toBe('campaign-2026-10-03.zip');
  });
});
