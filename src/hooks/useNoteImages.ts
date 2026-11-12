import { useLayoutEffect, type RefObject } from 'react';
import { getCampaignImage } from '../db/images';
import { createImageCache } from '../lib/imageCache';
import { createImageUrl } from '../lib/imageUrl';

/** How many note images to keep loaded when no page shows them. */
const MAX_UNUSED_IMAGES = 30;

/** As in useMapImage: a dropped URL stays valid a moment, in case a page still renders it. */
const REVOKE_DELAY_MS = 2000;

/** Keyed by `<campaign id>/<image id>`. A note image never changes, so an entry never goes stale. */
const cache = createImageCache(
  async (key: string) => {
    const [campaignId = '', imageId = ''] = key.split('/');
    const blob = await getCampaignImage(campaignId, imageId);
    return blob ? createImageUrl(blob) : null;
  },
  (url) => window.setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS),
  MAX_UNUSED_IMAGES,
);

/** Swaps an image that can't be shown for the same placeholder as an image from elsewhere. */
function markBroken(image: HTMLImageElement): void {
  const placeholder = document.createElement('span');
  placeholder.className = 'note-image-broken';
  placeholder.title = 'This image was deleted or can’t be shown.';
  placeholder.textContent = image.alt || 'Image not shown';
  image.replaceWith(placeholder);
}

/**
 * Fills in the note images in rendered body HTML (`renderBody` leaves them
 * without a source). Each comes from the campaign's own images, through
 * createImageUrl; a missing one, or one from another campaign, becomes a
 * broken placeholder. Pass the same `html` the container shows, so the
 * images are filled in again whenever it changes.
 */
export function useNoteImages(container: RefObject<HTMLElement | null>, html: string, campaignId: string): void {
  useLayoutEffect(() => {
    const root = container.current;
    if (!root) return;
    let cancelled = false;
    const keys: string[] = [];
    for (const image of root.querySelectorAll<HTMLImageElement>('img[data-image-id]')) {
      const key = `${campaignId}/${image.dataset.imageId ?? ''}`;
      keys.push(key);
      image.onerror = () => markBroken(image);
      // Already loaded: set it before the first paint, so it doesn't flash.
      const cached = cache.peek(key);
      if (cached) image.src = cached;
      void cache.acquire(key).then((url) => {
        if (cancelled) return;
        if (url === null) markBroken(image);
        else if (image.getAttribute('src') !== url) image.src = url;
      });
    }
    return () => {
      cancelled = true;
      for (const key of keys) cache.release(key);
    };
  }, [container, html, campaignId]);
}
