// Names: which folders, tags, and fields mean what.

import type { TemplateType } from '../../db/schema';

export type DetectableTemplate = Exclude<TemplateType, 'blank'>;

/** Folder names, tags, and `type:` values that name a template. Matched whole, or by their last word. */
const TEMPLATE_NAMES: Record<DetectableTemplate, string[]> = {
  npc: [
    'npc',
    'npcs',
    'character',
    'characters',
    'person',
    'persons',
    'people',
    'pc',
    'pcs',
    'cast',
    'villain',
    'villains',
    'ally',
    'allies',
    'contact',
    'contacts',
    'companion',
    'companions',
  ],
  location: [
    'location',
    'locations',
    'place',
    'places',
    'geography',
    'region',
    'regions',
    'city',
    'cities',
    'town',
    'towns',
    'village',
    'villages',
    'settlement',
    'settlements',
    'dungeon',
    'dungeons',
    'building',
    'buildings',
    'landmark',
    'landmarks',
    'area',
    'areas',
    'country',
    'countries',
    'kingdom',
    'kingdoms',
    'nation',
    'nations',
    'realm',
    'realms',
    'shop',
    'shops',
    'tavern',
    'taverns',
    'inn',
    'inns',
    'poi',
    'point of interest',
    'points of interest',
  ],
  faction: [
    'faction',
    'factions',
    'organization',
    'organizations',
    'organisation',
    'organisations',
    'org',
    'orgs',
    'group',
    'groups',
    'guild',
    'guilds',
    'cult',
    'cults',
    'clan',
    'clans',
    'company',
    'companies',
    'government',
    'governments',
  ],
  item: [
    'item',
    'items',
    'equipment',
    'gear',
    'loot',
    'treasure',
    'treasures',
    'artifact',
    'artifacts',
    'artefact',
    'artefacts',
    'weapon',
    'weapons',
    'armor',
    'armour',
    'relic',
    'relics',
    'inventory',
  ],
  session: [
    'session',
    'sessions',
    'session note',
    'session notes',
    'session log',
    'session logs',
    'log',
    'logs',
    'journal',
    'journals',
    'recap',
    'recaps',
    'adventure log',
  ],
  lore: [
    'lore',
    'history',
    'histories',
    'legend',
    'legends',
    'myth',
    'myths',
    'mythology',
    'religion',
    'religions',
    'god',
    'gods',
    'deity',
    'deities',
    'pantheon',
    'cosmology',
    'plane',
    'planes',
    'worldbuilding',
  ],
};

/**
 * Folder names that hold notes which fit no template. A note whose closest
 * named folder is one of these stays blank, instead of taking a template from
 * a folder further up.
 */
const NON_TEMPLATE_NAMES = [
  'bestiary',
  'monster',
  'monsters',
  'creature',
  'creatures',
  'rules',
  'mechanics',
  'spell',
  'spells',
  'class',
  'classes',
  'race',
  'races',
  'species',
  'attachments',
  'assets',
  'images',
];

/** Lower case, and anything that isn't a letter or digit becomes one space. Numbers alone are dropped. */
function words(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== '' && !/^\d+$/.test(word));
}

/** A template, null for a known non-template name, or undefined if the name means nothing. */
export function templateForName(name: string): DetectableTemplate | null | undefined {
  const nameWords = words(name);
  const candidates = [nameWords.join(' '), nameWords.at(-1) ?? ''];
  for (const candidate of candidates) {
    for (const template of Object.keys(TEMPLATE_NAMES) as DetectableTemplate[]) {
      if (TEMPLATE_NAMES[template].includes(candidate)) return template;
    }
    if (NON_TEMPLATE_NAMES.includes(candidate)) return null;
  }
  return undefined;
}

/** Field names, as `normalizeKey` returns them, that fill each template field. */
export const FIELD_NAMES: Record<DetectableTemplate, Record<string, string[]>> = {
  npc: {
    location: ['location', 'current location', 'home', 'lives in', 'residence', 'based in', 'hometown', 'whereabouts'],
    faction: [
      'faction',
      'factions',
      'affiliation',
      'affiliations',
      'organization',
      'organisation',
      'allegiance',
      'member of',
      'guild',
    ],
    status: ['status', 'condition'],
  },
  location: {
    parentLocation: [
      'parent',
      'parent location',
      'located in',
      'part of',
      'within',
      'region',
      'location',
      'country',
      'kingdom',
    ],
    regionMap: ['region map', 'map', 'maps', 'world map', 'local map', 'city map', 'area map'],
  },
  faction: {
    headquarters: ['headquarters', 'hq', 'base', 'base of operations', 'seat', 'based in', 'location', 'home'],
    leader: ['leader', 'leaders', 'led by', 'head', 'ruler', 'boss', 'leadership'],
  },
  item: {
    owner: ['owner', 'owned by', 'current owner', 'holder', 'wielder', 'carried by', 'bearer'],
    location: ['location', 'current location', 'found in', 'found at', 'kept in', 'whereabouts'],
  },
  session: {
    sessionNumber: ['session number', 'session no', 'session num'],
    date: ['date', 'session date', 'played on', 'date played', 'real date', 'irl date'],
  },
  lore: {},
};

/**
 * Field names that only one kind of note tends to have. Used to pick a
 * template when nothing else did; a note whose fields point at two templates
 * equally stays blank.
 */
export const SIGNATURE_FIELDS: Record<DetectableTemplate, string[]> = {
  npc: ['race', 'class', 'occupation', 'profession', 'pronouns', 'gender', 'faction', 'affiliation', 'allegiance'],
  location: ['population', 'terrain', 'climate', 'government', 'parent location', 'located in'],
  faction: ['leader', 'leaders', 'headquarters', 'hq', 'members', 'base of operations'],
  item: ['rarity', 'attunement', 'requires attunement', 'owner', 'owned by', 'wielder', 'item type'],
  session: ['session date', 'session number', 'players present', 'date played'],
  lore: [],
};

/** Frontmatter properties that say what kind of note this is. */
export const TYPE_KEYS = ['type', 'category', 'template', 'kind', 'note type', 'notetype'];
export const TAG_KEYS = ['tags', 'tag'];
export const ALIAS_KEYS = ['aliases', 'alias'];
/** Frontmatter properties about how Obsidian shows the note, dropped on import. */
export const DISPLAY_KEYS = ['cssclass', 'cssclasses', 'publish', 'permalink', 'obsidianuimode', 'banner', 'icon'];

/** "**Parent_Location**" → "parent location". */
export function normalizeKey(key: string): string {
  return key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[*`]/g, '')
    .replace(/[\s_-]+/g, ' ')
    .trim();
}

/** Properties and fields that name a picture for the note: it becomes the note's main image. */
export const IMAGE_KEYS = ['image', 'portrait', 'picture', 'main image'];
