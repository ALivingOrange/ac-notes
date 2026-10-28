import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useState } from 'react';
import { getMapImage } from '../db/maps';
import { mayBeDrawing, parseDrawingSvg, type Drawing } from '../lib/drawing';

/**
 * The drawing a map's image was made from, if it was drawn in the app; null
 * for an uploaded image (or none), undefined while loading. Follows the image
 * when it is replaced.
 */
export function useMapDrawing(mapId: string): Drawing | null | undefined {
  const image = useLiveQuery(async () => (await getMapImage(mapId)) ?? null, [mapId]);
  const [state, setState] = useState<{ image: Blob; drawing: Drawing | null }>();

  useEffect(() => {
    if (!image || !mayBeDrawing(image)) return;
    let cancelled = false;
    void image.text().then(
      (text) => !cancelled && setState({ image, drawing: parseDrawingSvg(text) }),
      () => !cancelled && setState({ image, drawing: null }),
    );
    return () => {
      cancelled = true;
    };
  }, [image]);

  if (image === undefined) return undefined;
  if (image === null || !mayBeDrawing(image)) return null;
  return state?.image === image ? state.drawing : undefined;
}
