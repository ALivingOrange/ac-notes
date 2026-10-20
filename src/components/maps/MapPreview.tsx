import type { CampaignMap } from '../../db/schema';
import { useMapImage } from '../../hooks/useMapImage';

/** A read-only peek at a map: its title and a picture of it. Only mounted while a link is hovered. */
export function MapPreview({ map }: { map: CampaignMap }) {
  const image = useMapImage(map.id);

  return (
    <div className="note-preview">
      <div className="note-preview-header">
        <strong>{map.title || 'Untitled'}</strong>
        <span className="template-tag">Map</span>
      </div>
      {image && <img className="map-preview-image" src={image.url} alt="" />}
    </div>
  );
}
