import { useMapImage } from '../../hooks/useMapImage';

/**
 * A map pin opened up into a round peek at the map it leads to, centered on
 * the pin. Part of the pin, so it can be clicked to zoom in. Only mounted
 * while the pin is hovered.
 */
export function MapPinBubble({ mapId }: { mapId: string }) {
  const image = useMapImage(mapId);
  if (!image) return null;

  return (
    <span className="map-pin-bubble" aria-hidden="true">
      <img src={image.url} alt="" draggable={false} />
    </span>
  );
}
