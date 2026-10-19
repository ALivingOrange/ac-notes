import { useEffect, useState } from 'react';
import { getMapImage } from '../db/maps';
import { createImageCache } from '../lib/imageCache';
import type { Size } from '../lib/mapView';

export interface LoadedImage extends Size {
  /** An object URL for the image Blob, valid while a component uses it. */
  url: string;
}

/** Used when the browser reports no size, which happens for some SVGs. */
const FALLBACK_SIZE: Size = { width: 1000, height: 1000 };

/** How many map images to keep loaded when no page shows them. */
const MAX_UNUSED_IMAGES = 6;

/**
 * How long a dropped image's URL stays valid. A page can render a cached URL
 * in the same update that drops it; this gives it time to load a fresh one.
 */
const REVOKE_DELAY_MS = 2000;

/** Loads a map's image from the database, measures it, and decodes it so it draws on the first frame. */
async function loadMapImage(mapId: string): Promise<LoadedImage | null> {
  const blob = await getMapImage(mapId);
  if (!blob) return null;
  const url = URL.createObjectURL(blob);
  const probe = new Image();
  probe.src = url;
  try {
    await new Promise<void>((resolve, reject) => {
      probe.onload = () => resolve();
      probe.onerror = () => reject(new Error('The browser can’t display this image.'));
    });
  } catch {
    URL.revokeObjectURL(url);
    return null;
  }
  // Some browsers can't decode some SVGs ahead of time; they still draw fine.
  await probe.decode().catch(() => undefined);
  const hasSize = probe.naturalWidth > 0 && probe.naturalHeight > 0;
  const size = hasSize ? { width: probe.naturalWidth, height: probe.naturalHeight } : FALLBACK_SIZE;
  return { url, ...size };
}

const cache = createImageCache(
  loadMapImage,
  (image) => window.setTimeout(() => URL.revokeObjectURL(image.url), REVOKE_DELAY_MS),
  MAX_UNUSED_IMAGES,
);

/** Loads a map's image ahead of time, so the page that shows it doesn't flash empty first. */
export function preloadMapImage(mapId: string): Promise<void> {
  return cache.preload(mapId);
}

/**
 * Loads a map's image from the database and measures it. Returns undefined
 * while loading and null if the map or its image is missing or can't be shown.
 * An image that is already loaded (see `preloadMapImage`) is returned on the first render.
 */
export function useMapImage(mapId: string | undefined): LoadedImage | null | undefined {
  const [state, setState] = useState<{ mapId: string; image: LoadedImage | null }>();

  useEffect(() => {
    if (mapId === undefined) return;
    let cancelled = false;
    void cache.acquire(mapId).then((image) => {
      if (!cancelled) setState({ mapId, image });
    });
    return () => {
      cancelled = true;
      cache.release(mapId);
    };
  }, [mapId]);

  if (mapId === undefined) return null;
  if (state?.mapId === mapId) return state.image;
  return cache.peek(mapId);
}
