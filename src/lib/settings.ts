// User settings from the Settings page (#/settings). Like other preferences
// they belong to this browser, not to a campaign, so they live in
// localStorage and aren't part of backups.
//
// Components read them with useSettings(), which re-renders when they change,
// including from another tab.

import { readAppearance, type Appearance } from './appearance';
import type { ScrollMode } from './mapView';
import { loadPreference, preferenceStorageKey, savePreference } from './preferences';
import { readShortcutSettings, type ShortcutSettings } from './shortcuts';

export interface Settings {
  shortcuts: ShortcutSettings;
  maps: MapSettings;
  appearance: Appearance;
}

export interface MapSettings {
  /**
   * Scrolling past the zoom limits goes somewhere: out past the farthest zoom
   * to the map above, in past the closest zoom to the pin nearest the mouse.
   * Also: scrolling in on a pin showing its preview opens it, and scrolling
   * down past the end of a note opened from a pin goes back to its map.
   * When false, scrolling only zooms (and a note only scrolls).
   */
  scrollNavigation: boolean;
  /**
   * What scrolling on a map does. 'zoom' (for a mouse wheel): scrolling
   * zooms. 'pan' (for a trackpad): two-finger scrolling moves the map and a
   * pinch zooms. Ctrl+scroll zooms in both.
   */
  scrollMode: ScrollMode;
}

export const DEFAULT_MAP_SETTINGS: MapSettings = { scrollNavigation: true, scrollMode: 'zoom' };

function readMapSettings(value: unknown): MapSettings {
  const stored = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  return {
    scrollNavigation:
      typeof stored.scrollNavigation === 'boolean' ? stored.scrollNavigation : DEFAULT_MAP_SETTINGS.scrollNavigation,
    scrollMode:
      stored.scrollMode === 'zoom' || stored.scrollMode === 'pan' ? stored.scrollMode : DEFAULT_MAP_SETTINGS.scrollMode,
  };
}

const SETTINGS_PREFERENCE = 'settings';

/** Stored settings; anything missing or unreadable gets its default. */
export function readSettings(json: string | undefined): Settings {
  let stored: unknown;
  try {
    stored = JSON.parse(json ?? '{}');
  } catch {
    stored = {};
  }
  const sections = typeof stored === 'object' && stored !== null ? (stored as Record<string, unknown>) : {};
  return {
    shortcuts: readShortcutSettings(sections.shortcuts),
    maps: readMapSettings(sections.maps),
    appearance: readAppearance(sections.appearance),
  };
}

// The current settings, kept so useSyncExternalStore gets the same object until they change.
let current: Settings | undefined;
const listeners = new Set<() => void>();

export function getSettings(): Settings {
  current ??= readSettings(loadPreference(SETTINGS_PREFERENCE));
  return current;
}

export function saveSettings(settings: Settings): void {
  savePreference(SETTINGS_PREFERENCE, JSON.stringify(settings));
  current = settings;
  for (const listener of listeners) listener();
}

/** Calls `onChange` whenever the settings change, here or in another tab. Returns an unsubscribe function. */
export function subscribeSettings(onChange: () => void): () => void {
  function handleStorage(event: StorageEvent) {
    // A null key means the whole storage was cleared.
    if (event.key !== null && event.key !== preferenceStorageKey(SETTINGS_PREFERENCE)) return;
    current = undefined;
    onChange();
  }
  listeners.add(onChange);
  window.addEventListener('storage', handleStorage);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener('storage', handleStorage);
  };
}
