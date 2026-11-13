// The browser tab's title: the open note's or map's title, or the page's name,
// so tabs and the back button's history are readable. Bug reports never use it
// (a title is something the user wrote).

import { tagName } from './tags';
import type { Route } from './routes';

export const APP_NAME = 'AC Notes';

/** Titles of the open campaign's notes and maps, by id. */
export interface TitleSource {
  notesById: ReadonlyMap<string, { title: string }>;
  mapsById: ReadonlyMap<string, { title: string }>;
}

const PAGE_NAMES: Partial<Record<Route['page'], string>> = {
  campaign: 'Campaigns & backups',
  tags: 'Tags',
  settings: 'Settings',
  reportBug: 'Report a bug',
  verifyEmail: 'Confirm your email',
  resetPassword: 'Choose a new password',
};

function withAppName(name: string): string {
  return `${name} · ${APP_NAME}`;
}

/**
 * "Waterdeep · AC Notes" on a note or map page ("Untitled · AC Notes" with no
 * title), the page's name elsewhere, and just "AC Notes" on the home page or
 * while the notes load. A note or map that isn't in this campaign (deleted, or
 * in another one) also gets just "AC Notes".
 */
export function documentTitle(route: Route, titles: TitleSource | undefined): string {
  if (route.page === 'note' || route.page === 'map') {
    const record = route.page === 'note' ? titles?.notesById.get(route.noteId) : titles?.mapsById.get(route.mapId);
    if (!record) return APP_NAME;
    return withAppName(record.title.trim() || 'Untitled');
  }
  if (route.page === 'tag') return withAppName(tagName(route.path) || 'Tags');
  const name = PAGE_NAMES[route.page];
  return name ? withAppName(name) : APP_NAME;
}
