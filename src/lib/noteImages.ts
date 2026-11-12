// Images in note bodies. A note shows a picture with ordinary markdown image
// syntax whose source names a stored image by id: `![alt](image:<uuid>)`. The
// image itself is in the images table, like a map's. Any other source (a web
// address, data:, blob:, a file name) is never fetched; it renders as broken.

import { MAIN_IMAGE_FIELD_KEY, type FieldValue } from '../db/schema';
import { isPictureType } from './imageUrl';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const IMAGE_ID = new RegExp(`^${UUID}$`);
const IMAGE_SRC = new RegExp(`^image:(${UUID})$`);
/** Every `image:<uuid>` in a text, wherever it is. */
const IMAGE_REFERENCE = new RegExp(`image:(${UUID})`, 'g');

/** The markdown that shows a stored image. Alt text is optional; `[` and `]` are dropped so it stays one image. */
export function imageMarkdown(imageId: string, alt = ''): string {
  return `![${alt.replace(/[[\]\n]/g, '')}](image:${imageId})`;
}

/** The image id an image source names, or undefined for any other source. */
export function imageIdFromSrc(src: string): string | undefined {
  return IMAGE_SRC.exec(src)?.[1];
}

/**
 * The ids of every image a body names. It reads `image:<uuid>` anywhere in the
 * text, even in code or a broken image, so it may find more than renders but
 * never fewer: an image is only deleted when no body names it at all.
 */
export function imageIdsInBody(body: string): Set<string> {
  return new Set(Array.from(body.matchAll(IMAGE_REFERENCE), (match) => match[1] ?? ''));
}

/**
 * The id of the note's main image, or undefined if it has none. Imported files
 * may be hostile, so anything that isn't exactly an id counts as no main image.
 */
export function mainImageId(fields: Record<string, FieldValue>): string | undefined {
  const value = fields[MAIN_IMAGE_FIELD_KEY];
  return typeof value === 'string' && IMAGE_ID.test(value) ? value : undefined;
}

/** Whether a file can be added to a note: exact picture types only (`isPictureType`). */
export function isNoteImageType(type: string): boolean {
  return isPictureType(type);
}

/** The files among `files` that can be added to a note, in order. */
export function noteImageFiles(files: Iterable<File>): File[] {
  return Array.from(files).filter((file) => isNoteImageType(file.type));
}
