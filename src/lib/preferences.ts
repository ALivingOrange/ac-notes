// Small UI preferences kept in localStorage, such as which campaign is open
// and how the sidebar groups notes. They aren't campaign data, so they live
// outside the database and aren't part of backups.

const PREFIX = 'ac-notes.';

/** Preference key for the campaign that was open last. */
export const OPEN_CAMPAIGN_KEY = 'campaignId';

/** The localStorage key a preference is kept under, e.g. to recognize it in a `storage` event. */
export function preferenceStorageKey(key: string): string {
  return PREFIX + key;
}

export function loadPreference(key: string): string | undefined {
  try {
    return localStorage.getItem(preferenceStorageKey(key)) ?? undefined;
  } catch {
    return undefined; // storage can be blocked, e.g. in some private windows
  }
}

export function savePreference(key: string, value: string | undefined): void {
  try {
    if (value === undefined) localStorage.removeItem(preferenceStorageKey(key));
    else localStorage.setItem(preferenceStorageKey(key), value);
  } catch {
    // Not saved; the preference resets on the next visit.
  }
}
