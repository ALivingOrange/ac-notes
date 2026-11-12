// Rules for shrinking a big image: offered when a map is made (NewMapDialog),
// and done without asking for an image added to a note (shrinkIfBig).
// Fixed numbers, no guessing: the same image always gets the same offer.
// The canvas work itself is in shrinkImage below; everything above it is pure.

/** An image whose longest side is over this many pixels is big. Shrinking scales it down to exactly this. */
export const SHRINK_MAX_SIDE_PX = 4096;
/** An image file over this many bytes is big, whatever its size in pixels. */
export const SHRINK_MIN_BYTES = 2 * 1024 * 1024;
/** Quality for the lossy formats (WebP, JPEG), 0–1. */
export const SHRINK_QUALITY = 0.85;
/** A smaller copy is only offered if it is at most this share of the original's bytes. */
export const SHRINK_WORTH_RATIO = 0.9;

export interface ImageSize {
  width: number;
  height: number;
}

/**
 * Types that are never shrunk: SVG (drawn maps among them) is already small and
 * would lose its sharpness, and GIF/APNG would lose their animation.
 */
const NEVER_SHRUNK: ReadonlySet<string> = new Set(['image/svg+xml', 'image/gif', 'image/apng']);

/** Types that can't hold transparency, so their pixels needn't be checked. */
const NEVER_TRANSPARENT: ReadonlySet<string> = new Set(['image/jpeg', 'image/bmp']);

/** Whether an image of this type, size in bytes, and size in pixels gets the offer. */
export function shouldOfferShrink(type: string, bytes: number, size: ImageSize): boolean {
  if (NEVER_SHRUNK.has(type)) return false;
  return Math.max(size.width, size.height) > SHRINK_MAX_SIDE_PX || bytes > SHRINK_MIN_BYTES;
}

/**
 * The size of the smaller copy: the longest side becomes SHRINK_MAX_SIDE_PX
 * and the other keeps the aspect ratio (rounded to a whole pixel, at least 1).
 * An image that already fits keeps its size and is only re-encoded. Pins are
 * percentages, so they stay in place; the rounding moves them by under half a
 * pixel.
 */
export function shrunkSize(size: ImageSize): ImageSize {
  const longest = Math.max(size.width, size.height);
  if (longest <= SHRINK_MAX_SIDE_PX) return { width: size.width, height: size.height };
  const scale = SHRINK_MAX_SIDE_PX / longest;
  return size.width >= size.height
    ? { width: SHRINK_MAX_SIDE_PX, height: Math.max(1, Math.round(size.height * scale)) }
    : { width: Math.max(1, Math.round(size.width * scale)), height: SHRINK_MAX_SIDE_PX };
}

/** Whether pixels of an image of this type need checking for transparency. */
export function mayBeTransparent(type: string): boolean {
  return !NEVER_TRANSPARENT.has(type);
}

/**
 * The types to try encoding as, in order. WebP first (smaller, and it keeps
 * transparency); browsers that can't encode it hand back a PNG instead, so the
 * fallback is PNG for a transparent image and JPEG otherwise.
 */
export function shrinkOutputTypes(transparent: boolean): [preferred: string, fallback: string] {
  return transparent ? ['image/webp', 'image/png'] : ['image/webp', 'image/jpeg'];
}

/** Whether the smaller copy saves enough to be offered. */
export function isShrinkWorthIt(originalBytes: number, shrunkBytes: number): boolean {
  return shrunkBytes <= originalBytes * SHRINK_WORTH_RATIO;
}

/** "4096×3072" */
export function formatImageSize(size: ImageSize): string {
  return `${size.width}×${size.height}`;
}

// ---------------------------------------------------------------------------
// The canvas part (needs a browser)
// ---------------------------------------------------------------------------

/** What shrinkImage found out about an image. */
export type ShrinkCheck =
  /** Small enough, not shrinkable, or the browser couldn't read it: no offer. */
  | { kind: 'none' }
  /** Big, and the smaller copy saves enough. */
  | { kind: 'offer'; original: ImageSize; result: Blob; resultSize: ImageSize }
  /** Big, but a smaller copy wouldn't save enough. */
  | { kind: 'notSmaller'; original: ImageSize };

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement;
type AnyContext = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;

function makeCanvas(size: ImageSize): AnyCanvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(size.width, size.height);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  return canvas;
}

async function encode(canvas: AnyCanvas, type: string): Promise<Blob | null> {
  if (canvas instanceof HTMLCanvasElement) {
    return new Promise((resolve) => canvas.toBlob(resolve, type, SHRINK_QUALITY));
  }
  return canvas.convertToBlob({ type, quality: SHRINK_QUALITY });
}

/** Whether any pixel on the canvas is not fully opaque. */
function hasTransparency(context: AnyContext, size: ImageSize): boolean {
  const pixels = context.getImageData(0, 0, size.width, size.height).data;
  for (let i = 3; i < pixels.length; i += 4) {
    if (pixels[i] !== 255) return true;
  }
  return false;
}

/**
 * Checks a chosen image and, if it is big, makes the smaller copy. Never
 * throws: an image the browser can't decode or encode just gets no offer.
 */
export async function shrinkImage(image: Blob): Promise<ShrinkCheck> {
  if (NEVER_SHRUNK.has(image.type)) return { kind: 'none' };
  let bitmap: ImageBitmap | undefined;
  try {
    bitmap = await createImageBitmap(image);
    const original = { width: bitmap.width, height: bitmap.height };
    if (!shouldOfferShrink(image.type, image.size, original)) return { kind: 'none' };

    const size = shrunkSize(original);
    const canvas = makeCanvas(size);
    const context = canvas.getContext('2d') as AnyContext | null;
    if (!context) return { kind: 'none' };
    context.imageSmoothingEnabled = true;
    context.imageSmoothingQuality = 'high';
    context.drawImage(bitmap, 0, 0, size.width, size.height);
    bitmap.close();
    bitmap = undefined;

    const transparent = mayBeTransparent(image.type) && hasTransparency(context, size);
    const [preferred, fallback] = shrinkOutputTypes(transparent);
    let result = await encode(canvas, preferred);
    // A browser that can't encode WebP quietly returns a PNG instead.
    if (!result || result.type !== preferred) result = await encode(canvas, fallback);
    if (!result || (result.type !== preferred && result.type !== fallback)) return { kind: 'none' };

    if (!isShrinkWorthIt(image.size, result.size)) return { kind: 'notSmaller', original };
    return { kind: 'offer', original, result, resultSize: size };
  } catch {
    return { kind: 'none' };
  } finally {
    bitmap?.close();
  }
}

/**
 * The image to store for a note: the smaller copy when shrinkImage would offer
 * one (a portrait doesn't need full size), else the image as it is.
 */
export async function shrinkIfBig(image: Blob): Promise<Blob> {
  const check = await shrinkImage(image);
  return check.kind === 'offer' ? check.result : image;
}
