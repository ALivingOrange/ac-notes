import { useCallback, useEffect, useState } from 'react';
import {
  estimateUsage,
  requestPersistence,
  requestPersistenceOnce,
  type Persistence,
  type StorageUsage,
} from '../lib/storage';

/** How often the usage figure is refreshed while the app is open. */
const USAGE_REFRESH_MS = 15_000;

export interface StorageStatus {
  /** Undefined until the browser answers the request. */
  persistence: Persistence | undefined;
  /** Undefined until measured, or if the browser can't tell. */
  usage: StorageUsage | undefined;
  /** Measures usage again now, e.g. after an import. */
  refresh: () => void;
  /** Asks for persistent storage again, e.g. after it was denied. */
  askAgain: () => void;
}

/** Asks for persistent storage when the app starts, and keeps track of storage usage. */
export function useStorageStatus(): StorageStatus {
  const [persistence, setPersistence] = useState<Persistence>();
  const [usage, setUsage] = useState<StorageUsage>();

  const refresh = useCallback(() => {
    void estimateUsage().then(setUsage);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void requestPersistenceOnce().then((result) => {
      if (!cancelled) setPersistence(result);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, USAGE_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const askAgain = useCallback(() => {
    void requestPersistence().then(setPersistence);
  }, []);

  return { persistence, usage, refresh, askAgain };
}
