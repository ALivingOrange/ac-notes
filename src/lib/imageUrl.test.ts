import { describe, expect, it } from 'vitest';
import { createImageUrl } from './imageUrl';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><text>Düsseldorf</text><script>alert(1)</script></svg>';

/** The type a browser would be told the URL's content has. */
async function servedType(url: string): Promise<string> {
  const blob = await (await fetch(url)).blob();
  return blob.type;
}

describe('createImageUrl', () => {
  it('never gives an SVG a blob URL, which would have the app’s origin', async () => {
    const url = await createImageUrl(new Blob([SVG], { type: 'image/svg+xml' }));
    expect(url.startsWith('data:image/svg+xml;base64,')).toBe(true);
  });

  it('keeps the SVG’s bytes intact', async () => {
    const url = await createImageUrl(new Blob([SVG], { type: 'image/svg+xml' }));
    const bytes = Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (char) => char.charCodeAt(0));
    expect(new TextDecoder().decode(bytes)).toBe(SVG);
  });

  it.each(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'image/bmp'])(
    'leaves %s as it is',
    async (type) => {
      expect(await servedType(await createImageUrl(new Blob(['x'], { type })))).toBe(type);
    },
  );

  it.each([
    'text/html',
    'application/xhtml+xml',
    'text/xml',
    'image/foo+xml',
    // Not an exact SVG type, so an <img> won't draw it, and it must not open as one.
    'image/svg+xml;charset=utf-8',
    // Browsers read the last type in a list, so these are HTML.
    'image/png;,text/html',
    'image/png,text/html',
    '',
  ])('makes %j download instead of opening as a page', async (type) => {
    const url = await createImageUrl(new Blob(['<script>alert(1)</script>'], { type }));
    expect(url.startsWith('blob:')).toBe(true);
    expect(await servedType(url)).toBe('application/octet-stream');
  });
});
