// URLs for showing stored images. Images come from imported files, so they are
// untrusted: the user can open any <img> in its own tab ("Open image in new
// tab"), where the browser treats the file as a page. A blob: URL has the app's
// origin, so a script in that page could read every note and the backup key.

import { toBase64 } from './encryption';

const SVG_TYPE = 'image/svg+xml';

/** Types a browser only ever shows as a picture. */
const PICTURE_TYPES: ReadonlySet<string> = new Set([
  'image/apng',
  'image/avif',
  'image/bmp',
  'image/gif',
  'image/jpeg',
  'image/png',
  'image/vnd.microsoft.icon',
  'image/webp',
  'image/x-icon',
]);

/**
 * A URL for an <img> that can't run anything as the app, whatever the image
 * holds or claims to be. Every image shown in the app must get its URL here.
 *   - SVG (which can hold scripts) becomes a data: URL. Its origin is its own,
 *     so it can't reach the app's data, even opened as a page.
 *   - Picture types stay blob: URLs. An exact match only: "image/png;,text/html"
 *     looks like a PNG but browsers read it as HTML.
 *   - Any other type (a backup can claim "text/html") is replaced by one that
 *     downloads when opened. An <img> reads pictures by their bytes, so it
 *     still shows them.
 *
 * Free it with URL.revokeObjectURL, which does nothing for a data: URL.
 */
export async function createImageUrl(image: Blob): Promise<string> {
  if (image.type === SVG_TYPE) {
    return `data:${SVG_TYPE};base64,${toBase64(new Uint8Array(await image.arrayBuffer()))}`;
  }
  if (PICTURE_TYPES.has(image.type)) return URL.createObjectURL(image);
  return URL.createObjectURL(image.slice(0, image.size, 'application/octet-stream'));
}
