// Data model for AC Notes. This file is the source of truth and must stay in
// sync with the "Data model" section of CLAUDE.md. It holds only plain
// definitions, so code outside src/db/ can use them without loading the
// database; the Dexie tables are in database.ts.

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
  return (candidate.kind === 'note' || candidate.kind === 'map') && typeof candidate.id === 'string';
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

/** Plural names for headings such as "Characters in Waterdeep"; blank notes are "Other notes". */
export const TEMPLATE_PLURALS: Record<TemplateType, string> = {
  npc: 'Characters',
  location: 'Locations',
  faction: 'Factions',
  item: 'Items',
  session: 'Sessions',
  lore: 'Lore',
  blank: 'Other notes',
};

export const TEMPLATE_LABELS: Record<TemplateType, string> = {
  npc: 'Character',
  location: 'Location',
  faction: 'Faction',
  item: 'Item',
  session: 'Session',
  lore: 'Lore',
  blank: 'Blank',
};

/**
 * The key in a note's `fields` that holds the id of its main image (a portrait,
 * a picture of the place). Every template has it. It is not in `TEMPLATES`
 * because it is neither a text nor a link field.
 */
export const MAIN_IMAGE_FIELD_KEY = 'mainImage';

/**
 * The key in a note's `fields` that holds its tags: a JSON array string such as
 * `'["weapons/slashing","act 2"]'`, absent when empty. Every template has it.
 * Read it only through `noteTags` (src/lib/tags.ts).
 */
export const TAGS_FIELD_KEY = 'tags';

/**
 * The key in a session note's `fields` that holds its number, as text ("0", "12").
 * It is a normal template field (the user can edit it); the app assigns it when
 * the session is created or the template is switched. See src/lib/sessionNumber.ts.
 */
export const SESSION_NUMBER_FIELD_KEY = 'sessionNumber';

/** The session template's date field; Start session fills it with the day it was pressed (sessionDateText). */
export const SESSION_DATE_FIELD_KEY = 'date';

/** A template field holds either plain text or a link to a note/map. */
export type FieldValue = string | LinkRef;

export interface Note {
  id: string;
  campaignId: string;
  title: string;
  aliases: string[];
  template: TemplateType;
  /**
   * Keyed by FieldDef.key. Only fields that have a value are present. Also holds
   * the note's main image under MAIN_IMAGE_FIELD_KEY, whatever the template.
   */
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
  /**
   * For note link fields: the templates the picker searches, and (the first)
   * the template a note created from it gets. Left out: every note, and new
   * notes are blank. A note of another template still matches when its title
   * or alias is typed exactly.
   */
  noteTemplates?: readonly TemplateType[];
}

/** The fixed MVP templates from CLAUDE.md. */
export const TEMPLATES: Record<TemplateType, FieldDef[]> = {
  npc: [
    { key: 'location', label: 'Location', type: 'link', linkKind: 'note', noteTemplates: ['location'] },
    { key: 'faction', label: 'Faction', type: 'link', linkKind: 'note', noteTemplates: ['faction'] },
    { key: 'status', label: 'Status', type: 'text' },
  ],
  location: [
    {
      key: 'parentLocation',
      label: 'Parent location',
      type: 'link',
      linkKind: 'note',
      noteTemplates: ['location'],
    },
    { key: 'regionMap', label: 'Region map', type: 'link', linkKind: 'map' },
  ],
  faction: [
    { key: 'headquarters', label: 'Headquarters', type: 'link', linkKind: 'note', noteTemplates: ['location'] },
    { key: 'leader', label: 'Leader', type: 'link', linkKind: 'note', noteTemplates: ['npc'] },
  ],
  item: [
    { key: 'owner', label: 'Owner', type: 'link', linkKind: 'note', noteTemplates: ['npc', 'faction'] },
    { key: 'location', label: 'Location', type: 'link', linkKind: 'note', noteTemplates: ['location'] },
  ],
  session: [
    { key: 'sessionNumber', label: 'Session number', type: 'text' },
    { key: 'date', label: 'Date', type: 'text' },
  ],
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

/** The link field that says which faction a note belongs to. Only characters have one. */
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
  /** Id of the image (in the images table) holding this map's picture. */
  imageBlobId: string;
  /** Preferred zoom-out target. May point to a map that no longer exists. */
  primaryParentMapId?: string;
  /** Epoch milliseconds. */
  createdAt: number;
  /** Epoch milliseconds. */
  updatedAt: number;
}

/** An image as it is exported: a map's picture, or one shown in a note body (`![](image:<id>)`). */
export interface StoredImage {
  id: string;
  blob: Blob;
}

/**
 * An image as it is kept in this browser. It belongs to one campaign: only
 * that campaign's maps and note bodies can show it, and it is deleted once
 * none of them has used it for a while (see src/db/images.ts).
 */
export interface CampaignImage extends StoredImage {
  campaignId: string;
  /** When it was stored here (epoch milliseconds). Cleanup leaves younger images alone. */
  addedAt: number;
}

/** The key that opens online backups in this browser (see dataKeyStore.ts). Not campaign data, and never exported. */
export interface StoredDataKey {
  id: string;
  /** The session it belongs to. It isn't used for any other. */
  sessionToken: string;
  /** Can't be read out of the browser. */
  key: CryptoKey;
  /** Which of the account's data keys it is (its keyGeneration). Missing in rows kept before keys had numbers: 1. */
  generation?: number;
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
  /** Scrolling in past the maximum zoom never opens this pin. Only stored when true. */
  ignoreScrollZoom?: true;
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

/** Compound primary key of the linkIndex table (see the stores() call in database.ts). */
export type LinkIndexKey = [LinkKind, string, LinkVia, LinkKind, string];

export function newId(): string {
  return crypto.randomUUID();
}
