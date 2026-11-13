// Hash-based routes, so the back button and reloads work without a server.
//   #/            home
//   #/note/<id>   a note
//   #/map/<id>    a map
//   #/tags        every top-level tag
//   #/tag/<path>  a tag's page (the path is URI-encoded, e.g. weapons/slashing)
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
  | { page: 'tags' }
  | { page: 'tag'; path: string }
  /** `token` is as it appears in the link; only the server knows whether it is valid. */
  | { page: 'verifyEmail'; token: string }
  | { page: 'resetPassword'; token: string };

/** Parts of the campaign page that can be linked to. */
export type CampaignSection = 'onlineBackup';

export const CAMPAIGN_HREF = '#/campaign';
/** The Online backup section of the campaign page. */
export const ONLINE_BACKUP_HREF = '#/campaign/online-backup';
export const TAGS_HREF = '#/tags';
export const SETTINGS_HREF = '#/settings';
export const REPORT_BUG_HREF = '#/report-bug';

/** Must match the links the server emails (server/src/app.ts). */
const VERIFY_EMAIL_PREFIX = '#/verify-email/';
const RESET_PASSWORD_PREFIX = '#/reset-password/';

const TAG_PREFIX = '#/tag/';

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
  if (hash === TAGS_HREF) return { page: 'tags' };
  if (hash.startsWith(TAG_PREFIX) && hash.length > TAG_PREFIX.length) {
    return { page: 'tag', path: decode(hash.slice(TAG_PREFIX.length)) };
  }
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

export function tagHref(path: string): string {
  return `${TAG_PREFIX}${encodeURIComponent(path)}`;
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

// ---------------------------------------------------------------------------
// Going back after a delete
//
// The browser doesn't say what the previous history entry is, so each entry
// the app makes remembers the page before it in `history.state.acPrevious`:
// a hash, or null if going back there makes no sense (an emailed link, whose
// token shouldn't be kept). The first entry (opening the app) has none, since
// the page before it, if any, is outside the app. Back and forward bring each
// entry's state back with it.
// ---------------------------------------------------------------------------

const PREVIOUS_KEY = 'acPrevious';

/** What `history.state` remembers about the entry before this one; undefined if nothing. */
function previousHash(state: unknown): string | null | undefined {
  if (typeof state !== 'object' || state === null || !(PREVIOUS_KEY in state)) return undefined;
  const value = (state as Record<string, unknown>)[PREVIOUS_KEY];
  return typeof value === 'string' || value === null ? value : undefined;
}

/** The hash of a full URL, with no hash read as home. */
function hashOf(url: string): string {
  const index = url.indexOf('#');
  return index === -1 ? '' : url.slice(index);
}

/** Whether the page is an emailed link (verify email, reset password). */
function isEmailLink(hash: string): boolean {
  const page = parseRoute(hash).page;
  return page === 'verifyEmail' || page === 'resetPassword';
}

/** Starts remembering, for each new history entry, the page before it. Call once at startup. */
export function trackPreviousPages(): void {
  window.addEventListener('hashchange', (event) => {
    // Going back or forward brings the entry's own state back; only new entries have none.
    if (previousHash(history.state) !== undefined) return;
    const oldHash = hashOf(event.oldURL);
    const state: unknown = history.state;
    const base = typeof state === 'object' && state !== null ? state : {};
    history.replaceState({ ...base, [PREVIOUS_KEY]: isEmailLink(oldHash) ? null : oldHash }, '');
  });
}

/**
 * Where to go after deleting a note: back, if the page before it is in the
 * app and isn't the deleted note itself (or an emailed link); else home.
 * `previous` is the remembered hash (see `trackPreviousPages`).
 */
export function afterDeleteTarget(previous: string | null | undefined, deletedNoteId: string): 'back' | 'home' {
  if (previous === undefined || previous === null || isEmailLink(previous)) return 'home';
  const route = parseRoute(previous);
  return route.page === 'note' && route.noteId === deletedNoteId ? 'home' : 'back';
}

/** Leaves a note that was just deleted: back to the page before it when that is in the app, else home. */
export function leaveDeletedNote(noteId: string): void {
  if (afterDeleteTarget(previousHash(history.state), noteId) === 'back') history.back();
  else goHome();
}
