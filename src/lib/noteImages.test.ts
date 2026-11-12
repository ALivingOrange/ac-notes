import { describe, expect, it } from 'vitest';
import { imageIdFromSrc, imageIdsInBody, imageMarkdown, isNoteImageType, mainImageId } from './noteImages';

const id = '0f8fad5b-d9cb-469f-a165-70867728950e';
const other = '7c9e6679-7425-40de-944b-e07fc1f90ae7';

describe('note images', () => {
  it('writes markdown that names the image by id, keeping alt text to one image', () => {
    expect(imageMarkdown(id)).toBe(`![](image:${id})`);
    expect(imageMarkdown(id, 'Volo')).toBe(`![Volo](image:${id})`);
    expect(imageMarkdown(id, 'a [b]\nc')).toBe(`![a bc](image:${id})`);
  });

  it('reads an id only from an exact image: source', () => {
    expect(imageIdFromSrc(`image:${id}`)).toBe(id);
    expect(imageIdFromSrc(`image:${id.toUpperCase()}`)).toBeUndefined();
    expect(imageIdFromSrc(`https://x/image:${id}`)).toBeUndefined();
    expect(imageIdFromSrc('image:not-a-uuid')).toBeUndefined();
  });

  it('finds every image a body names, wherever it is', () => {
    const body = `![a](image:${id})\n\`![b](image:${other})\`\n![again](image:${id})`;
    expect(imageIdsInBody(body)).toEqual(new Set([id, other]));
    expect(imageIdsInBody('no images, [[id:x]]')).toEqual(new Set());
  });

  it('accepts exact picture types only', () => {
    for (const type of ['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/svg+xml']) {
      expect(isNoteImageType(type)).toBe(true);
    }
    for (const type of ['', 'text/html', 'image/png;,text/html', 'IMAGE/PNG', 'application/pdf']) {
      expect(isNoteImageType(type)).toBe(false);
    }
  });

  it('reads the main image only if the field is exactly an id', () => {
    expect(mainImageId({ mainImage: id })).toBe(id);
    expect(mainImageId({})).toBeUndefined();
    expect(mainImageId({ mainImage: id.toUpperCase() })).toBeUndefined();
    expect(mainImageId({ mainImage: `${id} ` })).toBeUndefined();
    expect(mainImageId({ mainImage: 'https://example.com/x.png' })).toBeUndefined();
    expect(mainImageId({ mainImage: { kind: 'note', id } })).toBeUndefined();
  });
});
