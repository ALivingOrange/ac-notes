import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { LoadedImage } from '../hooks/useMapImage';
import { drawnSize, percentToPixel, type Point, type Size } from '../lib/mapView';

/** The blurred image is drawn this many times larger than "covers the area". */
const BACKDROP_ZOOM = 2.5;

/** Where the image goes: scaled up and centered on `center` (percentages of the image). */
function backdropStyle(image: Size, center: Point, area: Size): CSSProperties {
  const scale = Math.max(area.width / image.width, area.height / image.height) * BACKDROP_ZOOM;
  const centerPx = percentToPixel(center, drawnSize(image, { x: 0, y: 0, scale }));
  const x = area.width / 2 - centerPx.x;
  const y = area.height / 2 - centerPx.y;
  return {
    width: image.width,
    height: image.height,
    transform: `translate(${x}px, ${y}px) scale(${scale})`,
  };
}

interface MapBackdropProps {
  image: LoadedImage;
  /** The point to center on, usually the pin that led here. Defaults to the middle of the image. */
  center?: Point;
}

/**
 * A map image drawn blurred, zoomed in, and centered on one point. Fills its
 * positioned parent and ignores the pointer, so clicks reach what's under it.
 */
export function MapBackdrop({ image, center = { x: 50, y: 50 } }: MapBackdropProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState<Size>();

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      const size = { width: element.clientWidth, height: element.clientHeight };
      if (size.width > 0 && size.height > 0) setArea(size);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    // The blur is on the wrapper so it is the same strength however much the image is scaled.
    <div ref={ref} className="map-backdrop" aria-hidden="true">
      {area && <img src={image.url} alt="" draggable={false} style={backdropStyle(image, center, area)} />}
    </div>
  );
}
