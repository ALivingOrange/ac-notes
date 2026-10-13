// LinkIndex repository. The index is derived data: callers replace a source's
// links as a whole after saving it, and never edit individual rows.

import { db, type LinkIndexEntry, type LinkKind, type LinkVia } from './schema';

/** One outgoing link, without the source columns. */
export interface LinkTarget {
  targetKind: LinkKind;
  targetId: string;
  via: LinkVia;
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
  const entries: LinkIndexEntry[] = targets.map((target) => ({
    sourceKind,
    sourceId,
    targetKind: target.targetKind,
    targetId: target.targetId,
    via: target.via,
  }));

  await db.transaction('rw', db.linkIndex, async () => {
    await deleteLinksForSource(sourceKind, sourceId);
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
