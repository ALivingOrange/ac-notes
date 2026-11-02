// Hash-based routes, so the back button and reloads work without a server.
//   #/            home
//   #/note/<id>   a note
//   #/map/<id>    a map
//   #/campaign    campaign settings: switch campaigns, backups, storage
//   #/settings    user settings, such as keyboard shortcuts
//   #/tutorial    a short tour with video clips
//   #/backup-key/<key>   asks whether to use an online backup key in this browser

export type Route =
  | { page: 'home' }
  | { page: 'campaign' }
  | { page: 'settings' }
  | { page: 'tutorial' }
  | { page: 'note'; noteId: string }
  | { page: 'map'; mapId: string }
  /** `key` is as it appears in the link, so it may not be a valid key. */
  | { page: 'backupKey'; key: string };

export const CAMPAIGN_HREF = '#/campaign';
export const SETTINGS_HREF = '#/settings';
export const TUTORIAL_HREF = '#/tutorial';

const BACKUP_KEY_PREFIX = '#/backup-key/';

/** Undoes encodeURIComponent; a hand-edited link with a broken % escape is kept as it is. */
function decode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

export function parseRoute(hash: string): Route {
  if (hash === CAMPAIGN_HREF) return { page: 'campaign' };
  if (hash === SETTINGS_HREF) return { page: 'settings' };
  if (hash === TUTORIAL_HREF) return { page: 'tutorial' };
  if (hash.startsWith(BACKUP_KEY_PREFIX) && hash.length > BACKUP_KEY_PREFIX.length) {
    return { page: 'backupKey', key: decode(hash.slice(BACKUP_KEY_PREFIX.length)) };
  }
  const match = /^#\/(note|map)\/([^/]+)$/.exec(hash);
  const id = match?.[2] ? decode(match[2]) : undefined;
  if (id === undefined) return { page: 'home' };
  return match?.[1] === 'map' ? { page: 'map', mapId: id } : { page: 'note', noteId: id };
}

export function noteHref(noteId: string): string {
  return `#/note/${encodeURIComponent(noteId)}`;
}

export function mapHref(mapId: string): string {
  return `#/map/${encodeURIComponent(mapId)}`;
}

export function backupKeyHref(key: string): string {
  return BACKUP_KEY_PREFIX + encodeURIComponent(key);
}

export function openNote(noteId: string): void {
  window.location.hash = noteHref(noteId);
}

export function openMap(mapId: string): void {
  window.location.hash = mapHref(mapId);
}

export function goHome(): void {
  window.location.hash = '#/';
}
