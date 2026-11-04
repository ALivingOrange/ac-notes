import { useEffect, useState, useSyncExternalStore } from 'react';
import { getMapImage } from '../db/maps';
import { createImageCache } from '../lib/imageCache';
import { createImageUrl } from '../lib/imageUrl';
import type { Size } from '../lib/mapView';

export interface LoadedImage extends Size {
  /** A URL for the image (see createImageUrl), valid while a component uses it. */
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
  const url = await createImageUrl(blob);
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

/**
 * Bumped by `reloadMapImage` when a map's image is replaced (an edited
 * drawing). The cache is keyed by map id and version, so pages showing the
 * map load the new image and the old one ages out of the cache.
 */
const versions = new Map<string, number>();
const versionListeners = new Set<() => void>();

function cacheKey(mapId: string): string {
  return `${mapId}#${versions.get(mapId) ?? 0}`;
}

function subscribeToVersions(listener: () => void): () => void {
  versionListeners.add(listener);
  return () => versionListeners.delete(listener);
}

/** Shows a map's new image wherever the map is on screen. Call after replacing it in the database. */
export function reloadMapImage(mapId: string): void {
  versions.set(mapId, (versions.get(mapId) ?? 0) + 1);
  for (const listener of versionListeners) listener();
}

const cache = createImageCache(
  (key: string) => loadMapImage(key.slice(0, key.lastIndexOf('#'))),
  (image) => window.setTimeout(() => URL.revokeObjectURL(image.url), REVOKE_DELAY_MS),
  MAX_UNUSED_IMAGES,
);

/** Loads a map's image ahead of time, so the page that shows it doesn't flash empty first. */
export function preloadMapImage(mapId: string): Promise<void> {
  return cache.preload(cacheKey(mapId));
}

/**
 * Loads a map's image from the database and measures it. Returns undefined
 * while loading and null if the map or its image is missing or can't be shown.
 * An image that is already loaded (see `preloadMapImage`) is returned on the first render.
 */
export function useMapImage(mapId: string | undefined): LoadedImage | null | undefined {
  const key = useSyncExternalStore(subscribeToVersions, () => (mapId === undefined ? undefined : cacheKey(mapId)));
  const [state, setState] = useState<{ mapId: string; key: string; image: LoadedImage | null }>();

  useEffect(() => {
    if (mapId === undefined || key === undefined) return;
    let cancelled = false;
    void cache.acquire(key).then((image) => {
      if (!cancelled) setState({ mapId, key, image });
    });
    return () => {
      cancelled = true;
      cache.release(key);
    };
  }, [mapId, key]);

  if (key === undefined) return null;
  if (state?.key === key) return state.image;
  // While a replaced image loads, the old one stays on screen.
  return cache.peek(key) ?? (state && state.mapId === mapId ? state.image : undefined);
}
