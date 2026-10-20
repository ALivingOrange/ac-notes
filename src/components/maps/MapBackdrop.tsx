import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import type { LoadedImage } from '../../hooks/useMapImage';
import type { MapScreenView } from '../../lib/mapTransition';
import { drawnSize, percentToPixel, type Point, type Size } from '../../lib/mapView';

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

/** Where the image goes: exactly where a map viewer drew it on screen. `areaAt` is this backdrop's top-left. */
function sameViewStyle(image: Size, screen: MapScreenView, areaAt: Point): CSSProperties {
  const x = screen.viewportAt.x - areaAt.x + screen.view.x;
  const y = screen.viewportAt.y - areaAt.y + screen.view.y;
  return {
    width: image.width,
    height: image.height,
    transform: `translate(${x}px, ${y}px) scale(${screen.view.scale})`,
  };
}

/** This backdrop's size and its top-left corner on screen. */
interface Area {
  size: Size;
  at: Point;
}

interface MapBackdropProps {
  image: LoadedImage;
  /** The point to center on, usually the pin that led here. Defaults to the middle of the image. */
  center?: Point;
  /** Draw the image where a map viewer had it on screen instead (wins over `center`). */
  sameAs?: MapScreenView;
  /** Extra classes, e.g. to animate it. */
  className?: string;
}

/**
 * A map image drawn blurred, either zoomed in and centered on one point or
 * left where the map viewer had it. Fills its positioned parent and ignores
 * the pointer, so clicks reach what's under it.
 */
export function MapBackdrop({ image, center = { x: 50, y: 50 }, sameAs, className }: MapBackdropProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [area, setArea] = useState<Area>();

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () => {
      const size = { width: element.clientWidth, height: element.clientHeight };
      const rect = element.getBoundingClientRect();
      if (size.width > 0 && size.height > 0) setArea({ size, at: { x: rect.left, y: rect.top } });
    };
    // Measure now, so the image is in the first frame; the observer's first call comes a frame late.
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  let style: CSSProperties | undefined;
  if (area) style = sameAs ? sameViewStyle(image, sameAs, area.at) : backdropStyle(image, center, area.size);

  return (
    // The blur is on the wrapper so it is the same strength however much the image is scaled.
    <div ref={ref} className={className ? `map-backdrop ${className}` : 'map-backdrop'} aria-hidden="true">
      {style && <img src={image.url} alt="" draggable={false} style={style} />}
    </div>
  );
}
