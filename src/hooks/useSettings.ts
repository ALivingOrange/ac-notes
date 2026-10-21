import { useSyncExternalStore } from 'react';
import { getSettings, subscribeSettings, type Settings } from '../lib/settings';

/** The user's settings, updated when they change (save them with saveSettings). */
export function useSettings(): Settings {
  return useSyncExternalStore(subscribeSettings, getSettings);
}
