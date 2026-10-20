import { useMapImage } from '../../hooks/useMapImage';
import { mapHref } from '../../lib/routes';

interface MapThumbnailProps {
  mapId: string;
  title: string;
}

/** A small picture of a map with its title underneath. Clicking it opens the map. */
export function MapThumbnail({ mapId, title }: MapThumbnailProps) {
  const image = useMapImage(mapId);

  return (
    <a className="map-thumbnail" href={mapHref(mapId)}>
      <figure>
        {image ? (
          <img src={image.url} alt="" draggable={false} />
        ) : (
          <span className="map-thumbnail-placeholder">{image === null ? 'Image missing' : ''}</span>
        )}
        <figcaption>{title || 'Untitled'}</figcaption>
      </figure>
    </a>
  );
}
