// The geometry for zooming between a map and the bubble of the pin that
// leads to it (MapPinBubble): in, a map grows out of the bubble; out, it
// shrinks back into it. The keyframes are in styles/maps.css.

import type { CSSProperties } from 'react';
import type { LoadedImage } from '../../hooks/useMapImage';
import { drawnSize, type Point, type Size, type View } from '../../lib/mapView';

/** The width of the image inside .map-pin-bubble (styles/maps.css): 144px less its 3px border. */
const BUBBLE_IMAGE_PX = 138;

/**
 * The keyframe start for a map growing out of the bubble it was peeked in
 * (.map-entering-bubble): the map's fitted view, shrunk and moved so that its
 * image looks as it did in the bubble (`object-fit: cover`, centered on
 * `bubbleAt`). The animation scales it up to where it belongs; zooming out,
 * it runs backwards to shrink a map into its bubble.
 */
export function bubbleEntryStyle(image: LoadedImage, view: View, bubbleAt: Point): CSSProperties {
  const scale = BUBBLE_IMAGE_PX / (Math.min(image.width, image.height) * view.scale);
  const drawn = drawnSize(image, view);
  const center = { x: view.x + drawn.width / 2, y: view.y + drawn.height / 2 };
  return {
    transformOrigin: '0 0',
    '--bubble-from': `translate(${bubbleAt.x - center.x * scale}px, ${bubbleAt.y - center.y * scale}px) scale(${scale})`,
  } as CSSProperties;
}

/**
 * Where the window onto the new map (.map-revealing) and the bubble's border
 * around it (.map-reveal-ring) start: the bubble's circle, as insets from the
 * viewport's edges. Both widen into a rounded rectangle past the edges.
 */
export function bubbleRevealStyle(viewport: Size, bubbleAt: Point): CSSProperties {
  const radius = BUBBLE_IMAGE_PX / 2;
  return {
    '--reveal-top': `${bubbleAt.y - radius}px`,
    '--reveal-right': `${viewport.width - bubbleAt.x - radius}px`,
    '--reveal-bottom': `${viewport.height - bubbleAt.y - radius}px`,
    '--reveal-left': `${bubbleAt.x - radius}px`,
    '--reveal-radius': `${radius}px`,
  } as CSSProperties;
}
