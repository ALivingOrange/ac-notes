import { describe, expect, it } from 'vitest';
import { imageMarkdown } from '../lib/noteImages';
import { createCampaign, deleteCampaign } from './campaigns';
import { db } from './database';
import { addNoteImage, deleteUnusedImages, getCampaignImage, isImageUsed, UNUSED_IMAGE_GRACE_MS } from './images';
import { createMap, deleteMap } from './maps';
import { createNote, deleteNote, updateNote } from './notes';

function png(text = 'png bytes'): Blob {
  return new Blob([text], { type: 'image/png' });
}

/** Cleanup as it runs once the grace period has passed for every image stored so far. */
function cleanUpLater(): Promise<number> {
  return deleteUnusedImages(Date.now() + UNUSED_IMAGE_GRACE_MS + 1);
}

describe('note images', () => {
  it('stores an image for the campaign and refuses anything but an exact picture type', async () => {
    const campaign = await createCampaign('C');
    const id = await addNoteImage(campaign.id, png());
    expect(await db.images.get(id)).toMatchObject({ id, campaignId: campaign.id });
    expect(await getCampaignImage(campaign.id, id)).toBeInstanceOf(Blob);
    await expect(addNoteImage(campaign.id, new Blob(['<p>'], { type: 'text/html' }))).rejects.toThrow();
    await expect(addNoteImage(campaign.id, new Blob(['x'], { type: 'image/png;,text/html' }))).rejects.toThrow();
  });

  it('never shows another campaign’s image', async () => {
    const mine = await createCampaign('Mine');
    const other = await createCampaign('Other');
    const id = await addNoteImage(other.id, png());
    expect(await getCampaignImage(mine.id, id)).toBeUndefined();
    expect(await getCampaignImage(mine.id, 'missing')).toBeUndefined();
  });
});

describe('main images', () => {
  it('counts as used, so cleanup keeps it after the grace period', async () => {
    const campaign = await createCampaign('C');
    const main = await addNoteImage(campaign.id, png('main'));
    const unused = await addNoteImage(campaign.id, png('unused'));
    await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc', fields: { mainImage: main } });
    expect(await db.transaction('r', db.notes, db.maps, () => isImageUsed(campaign.id, main))).toBe(true);
    expect(await db.transaction('r', db.notes, db.maps, () => isImageUsed(campaign.id, unused))).toBe(false);

    expect(await cleanUpLater()).toBe(1);
    expect(await db.images.get(main)).toBeDefined();
    expect(await db.images.get(unused)).toBeUndefined();
  });

  it("doesn't count when it is another campaign's note that has it", async () => {
    const campaign = await createCampaign('C');
    const other = await createCampaign('Other');
    const image = await addNoteImage(campaign.id, png());
    await createNote({ campaignId: other.id, title: 'Volo', template: 'npc', fields: { mainImage: image } });
    expect(await db.transaction('r', db.notes, db.maps, () => isImageUsed(campaign.id, image))).toBe(false);
    expect(await cleanUpLater()).toBe(1);
    expect(await db.images.get(image)).toBeUndefined();
  });
});

describe('deleteUnusedImages', () => {
  it('keeps an unused image stored under 24 hours ago (its note may be unsaved, in any tab)', async () => {
    const campaign = await createCampaign('C');
    const id = await addNoteImage(campaign.id, png());
    expect(await deleteUnusedImages()).toBe(0);
    expect(await deleteUnusedImages(Date.now() + UNUSED_IMAGE_GRACE_MS - 1000)).toBe(0);
    expect(await db.images.get(id)).toBeDefined();
  });

  it('deletes an unused image older than 24 hours, and keeps an old one that is used', async () => {
    const campaign = await createCampaign('C');
    const unused = await addNoteImage(campaign.id, png('unused'));
    const used = await addNoteImage(campaign.id, png('used'));
    await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc', body: imageMarkdown(used) });
    const dayAgo = Date.now() - UNUSED_IMAGE_GRACE_MS - 1;
    await db.images.bulkUpdate([
      { key: unused, changes: { addedAt: dayAgo } },
      { key: used, changes: { addedAt: dayAgo } },
    ]);

    expect(await deleteUnusedImages()).toBe(1);
    expect(await db.images.get(unused)).toBeUndefined();
    expect(await db.images.get(used)).toBeDefined();
  });

  it('deletes only images that no map and no note body in their campaign uses', async () => {
    const campaign = await createCampaign('C');
    const other = await createCampaign('Other');
    const map = await createMap({ campaignId: campaign.id, title: 'World', image: png('map') });
    const kept = await addNoteImage(campaign.id, png('kept'));
    const dropped = await addNoteImage(campaign.id, png('dropped'));
    const elsewhere = await addNoteImage(campaign.id, png('elsewhere'));
    await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc', body: imageMarkdown(kept) });
    await createNote({ campaignId: campaign.id, title: 'Code', template: 'blank', body: `\`${imageMarkdown(kept)}\`` });
    // Naming an image from another campaign doesn't keep it: that note can't show it.
    await createNote({ campaignId: other.id, title: 'Copied', template: 'blank', body: imageMarkdown(elsewhere) });

    expect(await cleanUpLater()).toBe(2);
    expect(await db.images.get(map.imageBlobId)).toBeDefined();
    expect(await db.images.get(kept)).toBeDefined();
    expect(await db.images.get(dropped)).toBeUndefined();
    expect(await db.images.get(elsewhere)).toBeUndefined();
    // Same records, same result.
    expect(await cleanUpLater()).toBe(0);
  });

  it('keeps an image while any note still names it, after a body edit or a deleted note', async () => {
    const campaign = await createCampaign('C');
    const id = await addNoteImage(campaign.id, png());
    const a = await createNote({ campaignId: campaign.id, title: 'A', template: 'npc', body: imageMarkdown(id) });
    const b = await createNote({
      campaignId: campaign.id,
      title: 'B',
      template: 'npc',
      body: imageMarkdown(id, 'Also'),
    });

    await deleteNote(a.id);
    expect(await cleanUpLater()).toBe(0);
    await updateNote(b.id, { body: 'Portrait removed.' });
    expect(await db.images.get(id)).toBeDefined(); // saving never deletes; the next cleanup does
    expect(await cleanUpLater()).toBe(1);
    expect(await db.images.get(id)).toBeUndefined();
  });
});

describe('deleting maps and campaigns', () => {
  it('deleting a map keeps its image if a note shows it, and deletes it otherwise', async () => {
    const campaign = await createCampaign('C');
    const shown = await createMap({ campaignId: campaign.id, title: 'Shown', image: png('shown') });
    const plain = await createMap({ campaignId: campaign.id, title: 'Plain', image: png('plain') });
    await createNote({
      campaignId: campaign.id,
      title: 'N',
      template: 'blank',
      body: imageMarkdown(shown.imageBlobId),
    });

    await deleteMap(shown.id);
    await deleteMap(plain.id);
    expect(await getCampaignImage(campaign.id, shown.imageBlobId)).toBeDefined();
    expect(await db.images.get(plain.imageBlobId)).toBeUndefined();
  });

  it('deleting a campaign deletes its note and map images, and no other campaign’s', async () => {
    const campaign = await createCampaign('C');
    const other = await createCampaign('Other');
    await createMap({ campaignId: campaign.id, title: 'World', image: png() });
    await addNoteImage(campaign.id, png());
    const otherImage = await addNoteImage(other.id, png());

    await deleteCampaign(campaign.id);
    expect(await db.images.toArray()).toEqual([expect.objectContaining({ id: otherImage })]);
  });
});
