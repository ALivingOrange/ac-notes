import { describe, expect, it } from 'vitest';
import { createImageUrl } from './imageUrl';
import {
  SHRINK_MAX_SIDE_PX,
  SHRINK_MIN_BYTES,
  formatImageSize,
  isShrinkWorthIt,
  mayBeTransparent,
  shouldOfferShrink,
  shrinkOutputTypes,
  shrunkSize,
} from './imageShrink';

const SMALL = { width: 2000, height: 1500 };
const BIG = { width: 8000, height: 6000 };

describe('shouldOfferShrink', () => {
  it('makes no offer for an image small in pixels and bytes', () => {
    expect(shouldOfferShrink('image/png', SHRINK_MIN_BYTES, SMALL)).toBe(false);
    expect(shouldOfferShrink('image/png', 1000, { width: SHRINK_MAX_SIDE_PX, height: 10 })).toBe(false);
  });

  it('offers for a long side over the limit, wide or tall', () => {
    expect(shouldOfferShrink('image/png', 1000, { width: SHRINK_MAX_SIDE_PX + 1, height: 10 })).toBe(true);
    expect(shouldOfferShrink('image/jpeg', 1000, { width: 10, height: SHRINK_MAX_SIDE_PX + 1 })).toBe(true);
  });

  it('offers for a file over the byte limit', () => {
    expect(shouldOfferShrink('image/png', SHRINK_MIN_BYTES + 1, SMALL)).toBe(true);
  });

  it.each(['image/svg+xml', 'image/gif', 'image/apng'])('never offers for %s', (type) => {
    expect(shouldOfferShrink(type, SHRINK_MIN_BYTES * 10, BIG)).toBe(false);
  });
});

describe('shrunkSize', () => {
  it('scales the longest side to the limit and keeps the aspect ratio', () => {
    expect(shrunkSize(BIG)).toEqual({ width: 4096, height: 3072 });
    expect(shrunkSize({ width: 6000, height: 8000 })).toEqual({ width: 3072, height: 4096 });
  });

  it('keeps an image that already fits at its size', () => {
    expect(shrunkSize(SMALL)).toEqual(SMALL);
  });

  it('rounds the short side to a whole pixel, never below 1', () => {
    expect(shrunkSize({ width: 10000, height: 3333 })).toEqual({ width: 4096, height: 1365 });
    expect(shrunkSize({ width: 100000, height: 1 })).toEqual({ width: 4096, height: 1 });
  });

  it('moves a pin by under half a pixel', () => {
    const original = { width: 9999, height: 7777 };
    const size = shrunkSize(original);
    const pinPercent = 37.123;
    const before = (pinPercent / 100) * original.height * (size.width / original.width);
    const after = (pinPercent / 100) * size.height;
    expect(Math.abs(after - before)).toBeLessThan(0.5);
  });
});

describe('output type', () => {
  it('checks pixels only for types that can be transparent', () => {
    expect(mayBeTransparent('image/jpeg')).toBe(false);
    expect(mayBeTransparent('image/png')).toBe(true);
    expect(mayBeTransparent('image/webp')).toBe(true);
  });

  it('tries WebP first, then PNG for transparent images and JPEG for opaque ones', () => {
    expect(shrinkOutputTypes(true)).toEqual(['image/webp', 'image/png']);
    expect(shrinkOutputTypes(false)).toEqual(['image/webp', 'image/jpeg']);
  });

  it.each([...shrinkOutputTypes(true), ...shrinkOutputTypes(false)])(
    'gives %s, which is shown as a picture',
    async (type) => {
      const url = await createImageUrl(new Blob(['x'], { type }));
      expect((await (await fetch(url)).blob()).type).toBe(type);
    },
  );
});

describe('isShrinkWorthIt', () => {
  it('offers the copy only if it saves at least a tenth', () => {
    expect(isShrinkWorthIt(1000, 900)).toBe(true);
    expect(isShrinkWorthIt(1000, 901)).toBe(false);
    expect(isShrinkWorthIt(1000, 1200)).toBe(false);
  });
});

it('formats a size as width×height', () => {
  expect(formatImageSize({ width: 4096, height: 3072 })).toBe('4096×3072');
});
