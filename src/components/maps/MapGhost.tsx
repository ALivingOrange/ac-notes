import type { CSSProperties } from 'react';
import { useMapImage } from '../../hooks/useMapImage';
import type { MapScreenView } from '../../lib/mapTransition';
import { percentToViewport, type Point } from '../../lib/mapView';
import { MapBackdrop } from './MapBackdrop';

interface MapGhostProps {
  /** The map that was just left, and how it was drawn. */
  screen: MapScreenView;
  /** Zoom away and fade out: 'in' growing around `towards`, 'out' shrinking into `into`. Undefined holds it still. */
  leaving?: 'in' | 'out';
  /** Zooming in: the pin being zoomed into, in percentages of the left map's image. */
  towards?: Point;
  /** Zooming out: where to shrink into (the pin to the left map), in viewport pixels. */
  into?: Point;
}

/**
 * The map that was just left, drawn sharp exactly where it was on screen
 * (with its blurred parent around it, if it had one), on top of the next
 * map's page. It covers the next map while that loads, then zooms away and
 * fades out over it, so one map blends into the other.
 */
export function MapGhost({ screen, leaving, towards, into }: MapGhostProps) {
  const image = useMapImage(screen.mapId);
  const backdropImage = useMapImage(screen.backdrop?.mapId);
  if (!image) return null;

  const { view, viewportAt, viewportSize } = screen;
  let origin: Point | undefined;
  if (leaving === 'in' && towards) origin = percentToViewport(towards, image, view);
  else if (leaving === 'out') origin = into;
  const style: CSSProperties = {
    left: viewportAt.x,
    top: viewportAt.y,
    width: viewportSize.width,
    height: viewportSize.height,
    transformOrigin: origin ? `${origin.x}px ${origin.y}px` : undefined,
  };
  return (
    <div className={leaving ? `map-ghost map-ghost-leaving-${leaving}` : 'map-ghost'} style={style} aria-hidden="true">
      {backdropImage && <MapBackdrop image={backdropImage} center={screen.backdrop?.center} />}
      <img
        src={image.url}
        alt=""
        draggable={false}
        style={{
          width: image.width,
          height: image.height,
          transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
        }}
      />
    </div>
  );
}
