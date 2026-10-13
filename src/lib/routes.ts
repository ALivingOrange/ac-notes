// Hash-based routes, so the back button and reloads work without a server.
//   #/            home
//   #/note/<id>   a note
//   #/map/<id>    a map
//   #/campaign    campaign settings: switch campaigns, backups, storage

export type Route =
  | { page: 'home' }
  | { page: 'campaign' }
  | { page: 'note'; noteId: string }
  | { page: 'map'; mapId: string };

export const CAMPAIGN_HREF = '#/campaign';

export function parseRoute(hash: string): Route {
  if (hash === CAMPAIGN_HREF) return { page: 'campaign' };
  const match = /^#\/(note|map)\/([^/]+)$/.exec(hash);
  const id = match?.[2] ? decodeURIComponent(match[2]) : undefined;
  if (id === undefined) return { page: 'home' };
  return match?.[1] === 'map' ? { page: 'map', mapId: id } : { page: 'note', noteId: id };
}

export function noteHref(noteId: string): string {
  return `#/note/${encodeURIComponent(noteId)}`;
}

export function mapHref(mapId: string): string {
  return `#/map/${encodeURIComponent(mapId)}`;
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
