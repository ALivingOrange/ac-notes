// LinkIndex repository. The index is derived data: callers replace a source's
// links as a whole after saving it, and never edit individual rows.

import { linkedRefs } from '../lib/wikilinks';
import { db } from './database';
import {
  isLinkRef,
  TEMPLATES,
  type LinkIndexEntry,
  type LinkKind,
  type LinkVia,
  type Note,
  type Pin,
} from './schema';

/** One outgoing link, without the source columns. */
export interface LinkTarget {
  targetKind: LinkKind;
  targetId: string;
  via: LinkVia;
}

/**
 * The links a note makes: wikilinks (to notes and maps) in its body, plus link fields of its
 * current template. Values left over from a previous template are kept on the
 * note but not indexed, because the editor doesn't show them.
 */
export function linksFromNote(note: Note): LinkTarget[] {
  const targets: LinkTarget[] = linkedRefs(note.body).map((ref) => ({
    targetKind: ref.kind,
    targetId: ref.id,
    via: 'wikilink',
  }));

  for (const field of TEMPLATES[note.template]) {
    const value = note.fields[field.key];
    if (field.type === 'link' && isLinkRef(value)) {
      targets.push({ targetKind: value.kind, targetId: value.id, via: 'field' });
    }
  }
  return targets;
}

/**
 * The links a map makes: one per pin that points at a note or map. URL pins
 * aren't links between records, so they aren't indexed.
 */
export function linksFromPins(pins: readonly Pin[]): LinkTarget[] {
  const targets: LinkTarget[] = [];
  for (const pin of pins) {
    if (isLinkRef(pin.target)) {
      targets.push({ targetKind: pin.target.kind, targetId: pin.target.id, via: 'pin' });
    }
  }
  return targets;
}

function toEntries(sourceKind: LinkKind, sourceId: string, targets: LinkTarget[]): LinkIndexEntry[] {
  return targets.map((target) => ({
    sourceKind,
    sourceId,
    targetKind: target.targetKind,
    targetId: target.targetId,
    via: target.via,
  }));
}

/**
 * Replaces every link that comes from the given source. Duplicate targets are
 * stored once, because the table's primary key is the whole row.
 */
export async function setLinksForSource(
  sourceKind: LinkKind,
  sourceId: string,
  targets: LinkTarget[],
): Promise<void> {
  await db.transaction('rw', db.linkIndex, async () => {
    await deleteLinksForSource(sourceKind, sourceId);
    await db.linkIndex.bulkPut(toEntries(sourceKind, sourceId, targets));
  });
}

/**
 * Re-derives the links a map makes from its pins. Must run inside a
 * transaction over pins and linkIndex.
 */
export async function refreshPinLinks(mapId: string): Promise<void> {
  const pins = await db.pins.where('mapId').equals(mapId).toArray();
  await setLinksForSource('map', mapId, linksFromPins(pins));
}

/**
 * Throws the index away and derives it again from every note and pin. The
 * result must equal what the incremental updates in the repositories produce
 * (invariant 2).
 */
export async function rebuildLinkIndex(): Promise<void> {
  await db.transaction('rw', db.notes, db.maps, db.pins, db.linkIndex, async () => {
    await db.linkIndex.clear();
    const notes = await db.notes.toArray();
    const entries = notes.flatMap((note) => toEntries('note', note.id, linksFromNote(note)));

    // Deleting a map deletes its pins, so every pin should have a map; any
    // that don't are skipped, like the incremental updates would.
    const mapIds = new Set(await db.maps.toCollection().primaryKeys());
    const pinsByMap = new Map<string, Pin[]>();
    for (const pin of await db.pins.toArray()) {
      if (!mapIds.has(pin.mapId)) continue;
      pinsByMap.set(pin.mapId, [...(pinsByMap.get(pin.mapId) ?? []), pin]);
    }
    for (const [mapId, pins] of pinsByMap) {
      entries.push(...toEntries('map', mapId, linksFromPins(pins)));
    }

    await db.linkIndex.bulkPut(entries);
  });
}

export async function deleteLinksForSource(sourceKind: LinkKind, sourceId: string): Promise<void> {
  await db.linkIndex.where('[sourceKind+sourceId]').equals([sourceKind, sourceId]).delete();
}

/** Links pointing at the given record (its backlinks). */
export function getBacklinks(targetKind: LinkKind, targetId: string): Promise<LinkIndexEntry[]> {
  return db.linkIndex.where('[targetKind+targetId]').equals([targetKind, targetId]).toArray();
}

/** How many other notes and maps link to the record (each counted once, however many links it has). */
export async function countLinkingRecords(targetKind: LinkKind, targetId: string): Promise<number> {
  const sources = new Set((await getBacklinks(targetKind, targetId)).map((link) => link.sourceId));
  sources.delete(targetId);
  return sources.size;
}

/** Links going out from the given record. */
export function getOutgoingLinks(sourceKind: LinkKind, sourceId: string): Promise<LinkIndexEntry[]> {
  return db.linkIndex.where('[sourceKind+sourceId]').equals([sourceKind, sourceId]).toArray();
}

/** Every row, ordered by primary key, so two indexes can be compared directly. */
export function getAllLinks(): Promise<LinkIndexEntry[]> {
  return db.linkIndex.toArray();
}

export async function clearLinkIndex(): Promise<void> {
  await db.linkIndex.clear();
}
