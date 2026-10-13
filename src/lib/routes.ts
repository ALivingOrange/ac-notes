// Hash-based routes, so the back button and reloads work without a server.
//   #/            home
//   #/note/<id>   a note

export type Route = { page: 'home' } | { page: 'note'; noteId: string };

export function parseRoute(hash: string): Route {
  const match = /^#\/note\/([^/]+)$/.exec(hash);
  return match?.[1] ? { page: 'note', noteId: decodeURIComponent(match[1]) } : { page: 'home' };
}

export function noteHref(noteId: string): string {
  return `#/note/${encodeURIComponent(noteId)}`;
}

export function openNote(noteId: string): void {
  window.location.hash = noteHref(noteId);
}

export function goHome(): void {
  window.location.hash = '#/';
}
