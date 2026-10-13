// Small UI preferences kept in localStorage, such as which campaign is open
// and how the sidebar groups notes. They aren't campaign data, so they live
// outside the database and aren't part of backups.

const PREFIX = 'ac-notes.';

export function loadPreference(key: string): string | undefined {
  try {
    return localStorage.getItem(PREFIX + key) ?? undefined;
  } catch {
    return undefined; // storage can be blocked, e.g. in some private windows
  }
}

export function savePreference(key: string, value: string | undefined): void {
  try {
    if (value === undefined) localStorage.removeItem(PREFIX + key);
    else localStorage.setItem(PREFIX + key, value);
  } catch {
    // Not saved; the preference resets on the next visit.
  }
}
