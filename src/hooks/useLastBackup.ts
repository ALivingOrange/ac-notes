import { useCallback, useSyncExternalStore } from 'react';
import { BACKUP_TIME_PREFERENCES, latestBackupTime, subscribeToBackupTimes } from '../lib/cloudSettings';
import { preferenceStorageKey } from '../lib/preferences';

const STORAGE_KEYS = new Set(BACKUP_TIME_PREFERENCES.map(preferenceStorageKey));

/** Notices changes made in this tab, and in other tabs (through `storage` events). */
function subscribe(onChange: () => void): () => void {
  const stop = subscribeToBackupTimes(onChange);
  function handleStorage(event: StorageEvent) {
    if (event.key === null || STORAGE_KEYS.has(event.key)) onChange();
  }
  window.addEventListener('storage', handleStorage);
  return () => {
    stop();
    window.removeEventListener('storage', handleStorage);
  };
}

/** When the campaign was last backed up online or exported from this browser (ISO 8601). Updates live. */
export function useLastBackup(campaignId: string): string | undefined {
  const getSnapshot = useCallback(() => latestBackupTime(campaignId), [campaignId]);
  return useSyncExternalStore(subscribe, getSnapshot);
}
