import { useEffect, useState } from 'react';
import { getMapImage } from '../db/maps';
import type { Size } from '../lib/mapView';

export interface LoadedImage extends Size {
  /** An object URL for the image Blob, valid while the component is mounted. */
  url: string;
}

/** Used when the browser reports no size, which happens for some SVGs. */
const FALLBACK_SIZE: Size = { width: 1000, height: 1000 };

/**
 * Loads a map's image from the database and measures it. Returns undefined
 * while loading and null if the map or its image is missing or can't be shown.
 */
export function useMapImage(mapId: string | undefined): LoadedImage | null | undefined {
  const [state, setState] = useState<{ mapId: string; image: LoadedImage | null }>();

  useEffect(() => {
    if (mapId === undefined) return;
    let cancelled = false;
    let url: string | undefined;

    void getMapImage(mapId).then((blob) => {
      if (cancelled) return;
      if (!blob) {
        setState({ mapId, image: null });
        return;
      }
      const objectUrl = URL.createObjectURL(blob);
      url = objectUrl;
      const probe = new Image();
      probe.onload = () => {
        if (cancelled) return;
        const hasSize = probe.naturalWidth > 0 && probe.naturalHeight > 0;
        const size = hasSize ? { width: probe.naturalWidth, height: probe.naturalHeight } : FALLBACK_SIZE;
        setState({ mapId, image: { url: objectUrl, ...size } });
      };
      probe.onerror = () => {
        if (!cancelled) setState({ mapId, image: null });
      };
      probe.src = objectUrl;
    });

    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [mapId]);

  if (mapId === undefined) return null;
  return state?.mapId === mapId ? state.image : undefined;
}
