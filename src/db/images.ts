// Image repository. An image belongs to one campaign and is used by that
// campaign's maps (`imageBlobId`), note bodies (`![](image:<id>)`), and notes'
// main images (`fields.mainImage`). It is
// deleted only once nothing in its campaign uses it, so deleting a note or a
// map never takes a picture something else still shows (invariant 4).

import { imageIdsInBody, isNoteImageType, mainImageId } from '../lib/noteImages';
import { db } from './database';
import { newId } from './schema';

/**
 * Cleanup only deletes an unused image stored at least this long ago. A
 * younger one may be waiting for its note to save, possibly in another tab, or
 * its markdown may be on the clipboard to paste elsewhere.
 */
export const UNUSED_IMAGE_GRACE_MS = 24 * 60 * 60 * 1000;

/**
 * Stores an image for a note body and returns its id, for `imageMarkdown`.
 * Refuses anything but an exact picture type. Nothing uses the image until the
 * body naming it is saved; one that never is goes in a cleanup a day later.
 */
export async function addNoteImage(campaignId: string, image: Blob): Promise<string> {
  if (!isNoteImageType(image.type)) throw new Error(`Not a picture type: ${image.type || 'unknown'}`);
  const id = newId();
  await db.images.add({ id, campaignId, blob: image, addedAt: Date.now() });
  return id;
}

/** The image, if it exists and belongs to the campaign. A note can't show another campaign's images. */
export async function getCampaignImage(campaignId: string, imageId: string): Promise<Blob | undefined> {
  const image = await db.images.get(imageId);
  return image?.campaignId === campaignId ? image.blob : undefined;
}

/**
 * Whether anything in the campaign uses the image: a map, a note body that
 * names it, or a note that has it as its main image. Must run inside a transaction over notes and maps.
 */
export async function isImageUsed(campaignId: string, imageId: string): Promise<boolean> {
  const mapUses = await db.maps
    .where('campaignId')
    .equals(campaignId)
    .filter((map) => map.imageBlobId === imageId)
    .count();
  if (mapUses > 0) return true;
  const noteUses = await db.notes
    .where('campaignId')
    .equals(campaignId)
    .filter((note) => imageIdsInBody(note.body).has(imageId) || mainImageId(note.fields) === imageId)
    .count();
  return noteUses > 0;
}

/**
 * Deletes every image that nothing in its campaign uses (no map's image, in no
 * note body, no note's main image) and that was stored over UNUSED_IMAGE_GRACE_MS before `now`.
 * Runs when the app starts. Not on every save: an image whose markdown was cut
 * (to paste elsewhere) or undone must still be there, and the grace period
 * covers a note still unsaved in this or another tab. Deterministic: same
 * records and time, same result. Returns how many were deleted.
 */
export async function deleteUnusedImages(now = Date.now()): Promise<number> {
  return db.transaction('rw', db.images, db.notes, db.maps, async () => {
    const used = new Set<string>();
    const usageKey = (campaignId: string, imageId: string) => `${campaignId}/${imageId}`;
    await db.maps.each((map) => {
      used.add(usageKey(map.campaignId, map.imageBlobId));
    });
    await db.notes.each((note) => {
      for (const imageId of imageIdsInBody(note.body)) used.add(usageKey(note.campaignId, imageId));
      const main = mainImageId(note.fields);
      if (main !== undefined) used.add(usageKey(note.campaignId, main));
    });
    const unused = await db.images
      .filter((image) => !used.has(usageKey(image.campaignId, image.id)) && now - image.addedAt > UNUSED_IMAGE_GRACE_MS)
      .primaryKeys();
    await db.images.bulkDelete(unused);
    return unused.length;
  });
}
