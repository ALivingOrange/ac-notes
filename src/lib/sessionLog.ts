// The session log: bullet lines in the active session note's body, written
// in stored wikilink format (no `|display`, so they follow renames). They are
// plain text, so the user can edit or delete them like any other line.

import type { CampaignMap, LinkIndexEntry, LinkRef, Note } from '../db/schema';
import { compareByTitle } from './compare';

/** The line logged when a note or map is marked relevant. */
export function relevantLine(target: LinkRef): string {
  const prefix = target.kind === 'map' ? 'map:' : 'id:';
  return `- [[${prefix}${target.id}]] deemed relevant`;
}

/** The line logged when a map is created during a session. */
export function mapCreatedLine(mapId: string): string {
  return `- [[map:${mapId}]] created`;
}

/** Adds a line at the end: directly under a bullet list, else after a blank line. */
export function appendLogLine(body: string, line: string): string {
  const trimmed = body.trimEnd();
  if (trimmed === '') return line;
  const lastLine = trimmed.slice(trimmed.lastIndexOf('\n') + 1);
  return trimmed + (lastLine.startsWith('- ') ? '\n' : '\n\n') + line;
}

/** Whether some line of the body is this line (ignoring surrounding spaces). */
export function hasLogLine(body: string, line: string): boolean {
  return body.split('\n').some((candidate) => candidate.trim() === line);
}

/** Removes every copy of a line. Returns the same string if it isn't there. */
export function removeLogLine(body: string, line: string): string {
  if (!hasLogLine(body, line)) return body;
  const kept = body.split('\n').filter((candidate) => candidate.trim() !== line);
  return kept
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd();
}

/** A note or map that took part in a session. */
export type SessionItem = { kind: 'note'; note: Note } | { kind: 'map'; map: CampaignMap };

/** Whether the note or map is one of the session's items. */
export function isInSession(items: readonly SessionItem[], target: LinkRef): boolean {
  return items.some((item) => item.kind === target.kind && itemRecord(item).id === target.id);
}

/**
 * What the "relevant to this session" control shows for a note or map:
 * `hidden` with no session (or for the session note itself), `bookmarked` when
 * the session's log marks it, `locked` when it is in the session for another
 * reason (so it can't be changed), else `available`.
 */
export function sessionBookmarkState(
  session: Note | undefined,
  target: LinkRef,
  inSession: boolean,
): 'hidden' | 'bookmarked' | 'locked' | 'available' {
  if (!session || (target.kind === 'note' && target.id === session.id)) return 'hidden';
  if (hasLogLine(session.body, relevantLine(target))) return 'bookmarked';
  return inSession ? 'locked' : 'available';
}

function itemRecord(item: SessionItem): { title: string; id: string } {
  return item.kind === 'note' ? item.note : item.map;
}

/**
 * What a session touched, by title then id: everything its body links to, and
 * every note whose body links to it. Leaves out the session itself, deleted
 * targets, and repeats.
 */
export function sessionItems(
  sessionId: string,
  outgoing: readonly LinkIndexEntry[],
  incoming: readonly LinkIndexEntry[],
  notesById: ReadonlyMap<string, Note>,
  mapsById: ReadonlyMap<string, CampaignMap>,
): SessionItem[] {
  const refs: LinkRef[] = [
    ...outgoing.map((entry): LinkRef => ({ kind: entry.targetKind, id: entry.targetId })),
    ...incoming
      .filter((entry) => entry.sourceKind === 'note' && entry.via === 'wikilink')
      .map((entry): LinkRef => ({ kind: 'note', id: entry.sourceId })),
  ];

  const seen = new Set<string>();
  const items: SessionItem[] = [];
  for (const ref of refs) {
    const key = `${ref.kind}:${ref.id}`;
    if (seen.has(key) || (ref.kind === 'note' && ref.id === sessionId)) continue;
    seen.add(key);
    if (ref.kind === 'note') {
      const note = notesById.get(ref.id);
      if (note) items.push({ kind: 'note', note });
    } else {
      const map = mapsById.get(ref.id);
      if (map) items.push({ kind: 'map', map });
    }
  }
  return items.sort((a, b) => compareByTitle(itemRecord(a), itemRecord(b)));
}
