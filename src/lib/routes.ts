// Hash-based routes, so the back button and reloads work without a server.
//   #/            home
//   #/note/<id>   a note
//   #/map/<id>    a map
//   #/campaign    campaign settings: switch campaigns, backups, storage
//   #/campaign/online-backup   the same page, scrolled to its Online backup section
//   #/settings    user settings, such as keyboard shortcuts
//   #/verify-email/<token>     confirms an online backup account's email (the link in the email)
//   #/reset-password/<token>   chooses a new password (the link in the email)
//   #/report-bug  write a bug report

export type Route =
  | { page: 'home' }
  /** `section` is the part of the page to scroll to, if the link names one. */
  | { page: 'campaign'; section?: CampaignSection }
  | { page: 'settings' }
  | { page: 'reportBug' }
  | { page: 'note'; noteId: string }
  | { page: 'map'; mapId: string }
  /** `token` is as it appears in the link; only the server knows whether it is valid. */
  | { page: 'verifyEmail'; token: string }
  | { page: 'resetPassword'; token: string };

/** Parts of the campaign page that can be linked to. */
export type CampaignSection = 'onlineBackup';

export const CAMPAIGN_HREF = '#/campaign';
/** The Online backup section of the campaign page. */
export const ONLINE_BACKUP_HREF = '#/campaign/online-backup';
export const SETTINGS_HREF = '#/settings';
export const REPORT_BUG_HREF = '#/report-bug';

/** Must match the links the server emails (server/src/app.ts). */
const VERIFY_EMAIL_PREFIX = '#/verify-email/';
const RESET_PASSWORD_PREFIX = '#/reset-password/';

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
  if (hash === ONLINE_BACKUP_HREF) return { page: 'campaign', section: 'onlineBackup' };
  if (hash === SETTINGS_HREF) return { page: 'settings' };
  if (hash === REPORT_BUG_HREF) return { page: 'reportBug' };
  if (hash.startsWith(VERIFY_EMAIL_PREFIX) && hash.length > VERIFY_EMAIL_PREFIX.length) {
    return { page: 'verifyEmail', token: decode(hash.slice(VERIFY_EMAIL_PREFIX.length)) };
  }
  if (hash.startsWith(RESET_PASSWORD_PREFIX) && hash.length > RESET_PASSWORD_PREFIX.length) {
    return { page: 'resetPassword', token: decode(hash.slice(RESET_PASSWORD_PREFIX.length)) };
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

/** Whether the URL currently points at the note. */
export function isNoteOpen(noteId: string): boolean {
  const route = parseRoute(window.location.hash);
  return route.page === 'note' && route.noteId === noteId;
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
