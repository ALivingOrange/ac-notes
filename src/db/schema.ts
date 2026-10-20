// Data model for AC Notes. This file is the source of truth and must stay in
// sync with the "Data model" section of CLAUDE.md.

import Dexie, { type Table } from 'dexie';

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

/** Kinds of records that can be linked to (and that can link to others). */
export type LinkKind = 'note' | 'map';

/** A link to another record. Links are always stored by id, never by title. */
export interface LinkRef {
  kind: LinkKind;
  id: string;
}

export function isLinkRef(value: unknown): value is LinkRef {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<LinkRef>;
  return (
    (candidate.kind === 'note' || candidate.kind === 'map') &&
    typeof candidate.id === 'string'
  );
}

// ---------------------------------------------------------------------------
// Campaigns
// ---------------------------------------------------------------------------

export interface Campaign {
  id: string;
  name: string;
  /** Notes starred by the user, shown in the sidebar. Order doesn't matter (shown by title). */
  favoriteNoteIds: string[];
  /** Recently opened notes, most recent first, at most RECENT_NOTES_LIMIT. */
  recentNoteIds: string[];
  /**
   * The session note being played right now, if any. Notes created while it
   * is set link to it (see src/lib/automation.ts).
   */
  activeSessionId?: string;
}

// ---------------------------------------------------------------------------
// Notes and templates
// ---------------------------------------------------------------------------

export type TemplateType = 'npc' | 'location' | 'faction' | 'item' | 'session' | 'lore' | 'blank';

/** Every template, in the order the template picker shows them. */
export const TEMPLATE_TYPES: TemplateType[] = ['npc', 'location', 'faction', 'item', 'session', 'lore', 'blank'];

export const TEMPLATE_LABELS: Record<TemplateType, string> = {
  npc: 'NPC',
  location: 'Location',
  faction: 'Faction',
  item: 'Item',
  session: 'Session',
  lore: 'Lore',
  blank: 'Blank',
};

/** A template field holds either plain text or a link to a note/map. */
export type FieldValue = string | LinkRef;

export interface Note {
  id: string;
  campaignId: string;
  title: string;
  aliases: string[];
  template: TemplateType;
  /** Keyed by FieldDef.key. Only fields that have a value are present. */
  fields: Record<string, FieldValue>;
  /** Markdown. Wikilinks are stored as `[[id:<uuid>|display]]`. */
  body: string;
  /** Epoch milliseconds. */
  createdAt: number;
  /** Epoch milliseconds. */
  updatedAt: number;
}

export interface FieldDef {
  key: string;
  label: string;
  type: 'text' | 'link';
  /** For link fields: what kind of record the picker should offer. */
  linkKind?: LinkKind;
}

/** The fixed MVP templates from CLAUDE.md. */
export const TEMPLATES: Record<TemplateType, FieldDef[]> = {
  npc: [
    { key: 'location', label: 'Location', type: 'link', linkKind: 'note' },
    { key: 'faction', label: 'Faction', type: 'link', linkKind: 'note' },
    { key: 'status', label: 'Status', type: 'text' },
  ],
  location: [
    { key: 'parentLocation', label: 'Parent location', type: 'link', linkKind: 'note' },
    { key: 'regionMap', label: 'Region map', type: 'link', linkKind: 'map' },
  ],
  faction: [
    { key: 'headquarters', label: 'Headquarters', type: 'link', linkKind: 'note' },
    { key: 'leader', label: 'Leader', type: 'link', linkKind: 'note' },
  ],
  item: [
    { key: 'owner', label: 'Owner', type: 'link', linkKind: 'note' },
    { key: 'location', label: 'Location', type: 'link', linkKind: 'note' },
  ],
  session: [{ key: 'date', label: 'Date', type: 'text' }],
  lore: [],
  blank: [],
};

/**
 * The link field that says where a note is, for templates that have one.
 * Notes created from a map pin get it filled in, and the sidebar's "by
 * location" view groups by it.
 */
export const LOCATION_FIELD_KEYS: Partial<Record<TemplateType, string>> = {
  npc: 'location',
  item: 'location',
  location: 'parentLocation',
  faction: 'headquarters',
};

/** The link field that says which faction a note belongs to. Only NPCs have one. */
export const FACTION_FIELD_KEYS: Partial<Record<TemplateType, string>> = {
  npc: 'faction',
};

// ---------------------------------------------------------------------------
// Maps, images, and pins
// ---------------------------------------------------------------------------

/** "Map" in CLAUDE.md. Named CampaignMap so it doesn't shadow the built-in Map. */
export interface CampaignMap {
  id: string;
  campaignId: string;
  title: string;
  /** Id of the StoredImage holding this map's picture. */
  imageBlobId: string;
  /** Preferred zoom-out target. May point to a map that no longer exists. */
  primaryParentMapId?: string;
  /** Epoch milliseconds. */
  createdAt: number;
  /** Epoch milliseconds. */
  updatedAt: number;
}

export interface StoredImage {
  id: string;
  blob: Blob;
}

export interface UrlTarget {
  kind: 'url';
  url: string;
}

export type PinTarget = LinkRef | UrlTarget;

export interface Pin {
  id: string;
  mapId: string;
  /** Percentage (0–100) of the image width. Never pixels. */
  x: number;
  /** Percentage (0–100) of the image height. Never pixels. */
  y: number;
  target: PinTarget;
  label?: string;
}

// ---------------------------------------------------------------------------
// LinkIndex (derived data, rebuilt from notes and pins; never edited by hand)
// ---------------------------------------------------------------------------

export type LinkVia = 'wikilink' | 'field' | 'pin';

/**
 * One link from a source record to a target record. For pins, the source is
 * the map the pin sits on.
 */
export interface LinkIndexEntry {
  sourceKind: LinkKind;
  sourceId: string;
  targetKind: LinkKind;
  targetId: string;
  via: LinkVia;
}

/** Compound primary key of the linkIndex table (see the stores() call below). */
export type LinkIndexKey = [LinkKind, string, LinkVia, LinkKind, string];

// ---------------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------------

export class AppDB extends Dexie {
  declare campaigns: Table<Campaign, string>;
  declare notes: Table<Note, string>;
  declare maps: Table<CampaignMap, string>;
  declare pins: Table<Pin, string>;
  declare images: Table<StoredImage, string>;
  declare linkIndex: Table<LinkIndexEntry, LinkIndexKey>;

  /** `name` is only changed by tests that need a separate database. */
  constructor(name = 'ac-notes') {
    super(name);
    this.version(1).stores({
      campaigns: 'id',
      notes: 'id, campaignId, [campaignId+template], updatedAt',
      maps: 'id, campaignId, primaryParentMapId',
      pins: 'id, mapId',
      images: 'id',
      // The primary key is made of every column, so the same link can only be
      // stored once, and rebuilding the index from scratch produces exactly the
      // same rows as incremental updates.
      linkIndex:
        '[sourceKind+sourceId+via+targetKind+targetId], [sourceKind+sourceId], [targetKind+targetId]',
    });
    // Version 2 adds favorites and recents to campaigns (not indexed, so the
    // stores stay the same). Existing campaigns start with empty lists.
    this.version(2)
      .stores({})
      .upgrade((tx) =>
        tx
          .table<Campaign, string>('campaigns')
          .toCollection()
          .modify((campaign) => {
            campaign.favoriteNoteIds ??= [];
            campaign.recentNoteIds ??= [];
          }),
      );
  }
}

export const db = new AppDB();

export function newId(): string {
  return crypto.randomUUID();
}
