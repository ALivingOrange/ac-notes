// The local link graph on a note's page: the note, and the notes and maps it
// links to or is linked from (depth 1). Derived from LinkIndex rows, never
// stored. The layout is plain geometry: no simulation, no randomness.

import type { CampaignMap, LinkIndexEntry, LinkKind, LinkRef, Note } from '../db/schema';
import { compareByTitle } from './compare';
import { DELETED_LABEL } from './format';

export type GraphNodeColor = 'location' | 'character' | 'note' | 'map' | 'broken';

export interface GraphNode {
  kind: LinkKind;
  id: string;
  title: string;
  color: GraphNodeColor;
  /** 'out' = the center links to it, 'in' = it links to the center, 'both'. */
  direction: 'out' | 'in' | 'both';
}

export interface LocalGraph {
  center: GraphNode;
  neighbors: GraphNode[];
}

export interface PlacedNode {
  node: GraphNode;
  x: number;
  y: number;
}

/** More neighbors than this go on two rings, and their labels show on hover only. */
export const CROWDED_NEIGHBORS = 12;

/** The title and color of a record, or undefined if it no longer exists. */
function describe(
  kind: LinkKind,
  id: string,
  notesById: ReadonlyMap<string, Note>,
  mapsById: ReadonlyMap<string, CampaignMap>,
): { title: string; color: GraphNodeColor } | undefined {
  if (kind === 'map') {
    const map = mapsById.get(id);
    return map && { title: map.title || 'Untitled', color: 'map' };
  }
  const note = notesById.get(id);
  if (!note) return undefined;
  const color = note.template === 'location' ? 'location' : note.template === 'npc' ? 'character' : 'note';
  return { title: note.title || 'Untitled', color };
}

/**
 * The center and each record it links to (outgoing rows) or that links to it
 * (incoming rows), once each, sorted by title. A deleted target is kept as a
 * broken node; a deleted source is left out, as in the backlinks panel.
 */
export function buildLocalGraph(
  center: LinkRef,
  outgoing: readonly LinkIndexEntry[],
  incoming: readonly LinkIndexEntry[],
  notesById: ReadonlyMap<string, Note>,
  mapsById: ReadonlyMap<string, CampaignMap>,
): LocalGraph {
  const found = new Map<string, GraphNode>();
  const add = (kind: LinkKind, id: string, direction: 'out' | 'in', keepMissing: boolean) => {
    if (kind === center.kind && id === center.id) return;
    const key = `${kind}:${id}`;
    const existing = found.get(key);
    if (existing) {
      if (existing.direction !== direction) existing.direction = 'both';
      return;
    }
    const info = describe(kind, id, notesById, mapsById);
    if (info) found.set(key, { kind, id, ...info, direction });
    else if (keepMissing) found.set(key, { kind, id, title: DELETED_LABEL[kind], color: 'broken', direction });
  };

  for (const entry of outgoing) add(entry.targetKind, entry.targetId, 'out', true);
  for (const entry of incoming) add(entry.sourceKind, entry.sourceId, 'in', false);

  const info = describe(center.kind, center.id, notesById, mapsById);
  return {
    center: {
      kind: center.kind,
      id: center.id,
      title: info?.title ?? DELETED_LABEL[center.kind],
      color: info?.color ?? 'broken',
      direction: 'both',
    },
    neighbors: [...found.values()].sort(compareByTitle),
  };
}

/**
 * Puts the center in the middle and the neighbors evenly round a circle,
 * starting at the top and going clockwise in title order. Past
 * `CROWDED_NEIGHBORS` they alternate between an inner and an outer ring.
 * Radii leave room at the edge for labels.
 */
export function layoutLocalGraph(
  graph: LocalGraph,
  width: number,
  height: number,
): { center: PlacedNode; neighbors: PlacedNode[] } {
  const cx = width / 2;
  const cy = height / 2;
  const reach = Math.min(width, height) / 2;
  const outer = reach * 0.72;
  const inner = reach * 0.42;
  const count = graph.neighbors.length;
  const twoRings = count > CROWDED_NEIGHBORS;

  const neighbors = graph.neighbors.map((node, index) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * index) / count;
    const radius = twoRings && index % 2 === 0 ? inner : outer;
    return { node, x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) };
  });
  return { center: { node: graph.center, x: cx, y: cy }, neighbors };
}
