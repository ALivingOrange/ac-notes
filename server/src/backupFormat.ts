// The campaign backup zip, which is also what the app uploads and downloads:
//   campaign.json        the campaign and its notes, maps, and pins, as stored
//   images/<id>.<ext>    one file per map image
//
// The app writes and reads it in src/db/backup.ts, and this file must stay
// compatible with that one. The server can't import it, because the app's code
// needs Dexie and the browser, so the types and checks are repeated here. If
// the app's data model changes, change both files and BACKUP_VERSION.

import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';

/** Written into campaign.json, so other zip files can be told apart from backups. */
export const BACKUP_FORMAT = 'ac-notes-campaign';
/** The newest layout this server understands. 2 added the lore template. */
export const BACKUP_VERSION = 2;

const MANIFEST_FILE = 'campaign.json';

// ---------------------------------------------------------------------------
// Records, as the app stores them (src/db/schema.ts)
// ---------------------------------------------------------------------------

export interface LinkRef {
  kind: 'note' | 'map';
  id: string;
}

export interface UrlTarget {
  kind: 'url';
  url: string;
}

export const TEMPLATE_TYPES = ['npc', 'location', 'faction', 'item', 'session', 'lore', 'blank'] as const;
export type TemplateType = (typeof TEMPLATE_TYPES)[number];

export interface Campaign {
  id: string;
  name: string;
  favoriteNoteIds: string[];
  recentNoteIds: string[];
  activeSessionId?: string;
}

export interface Note {
  id: string;
  campaignId: string;
  title: string;
  aliases: string[];
  template: TemplateType;
  fields: Record<string, string | LinkRef>;
  body: string;
  /** Epoch milliseconds. */
  createdAt: number;
  /** Epoch milliseconds. */
  updatedAt: number;
}

export interface CampaignMap {
  id: string;
  campaignId: string;
  title: string;
  imageBlobId: string;
  primaryParentMapId?: string;
  /** Epoch milliseconds. */
  createdAt: number;
  /** Epoch milliseconds. */
  updatedAt: number;
}

export interface Pin {
  id: string;
  mapId: string;
  /** Percentage (0–100) of the image width. */
  x: number;
  /** Percentage (0–100) of the image height. */
  y: number;
  target: LinkRef | UrlTarget;
  label?: string;
}

export interface Image {
  id: string;
  /** MIME type, e.g. "image/png". */
  type: string;
  bytes: Uint8Array;
}

/** Everything in one campaign. */
export interface CampaignBackup {
  /** When the app made the backup (ISO 8601), or '' if the file doesn't say. */
  exportedAt: string;
  campaign: Campaign;
  notes: Note[];
  maps: CampaignMap[];
  pins: Pin[];
  images: Image[];
}

/** One map image in campaign.json. The bytes are in `file`. */
interface ManifestImage {
  id: string;
  type: string;
  file: string;
}

/** The contents of campaign.json. */
interface Manifest extends Omit<CampaignBackup, 'images'> {
  format: typeof BACKUP_FORMAT;
  version: number;
  images: ManifestImage[];
}

/** A problem with an uploaded backup. The message is shown to the user. */
export class BackupFormatError extends Error {
  name = 'BackupFormatError';
}

// ---------------------------------------------------------------------------
// Writing a backup file
// ---------------------------------------------------------------------------

const IMAGE_EXTENSIONS: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
};

/** The backup as the bytes of a .zip file, laid out the way the app writes it. */
export function backupToZip(backup: CampaignBackup): Uint8Array {
  const imageFiles: Zippable = {};
  const images: ManifestImage[] = [];
  for (const image of backup.images) {
    const file = `images/${image.id}.${IMAGE_EXTENSIONS[image.type] ?? 'bin'}`;
    // Most image formats are compressed already, so they are stored as they are.
    imageFiles[file] = [image.bytes, { level: 0 }];
    images.push({ id: image.id, type: image.type, file });
  }

  const manifest: Manifest = { format: BACKUP_FORMAT, version: BACKUP_VERSION, ...backup, images };
  return zipSync({ [MANIFEST_FILE]: strToU8(JSON.stringify(manifest, null, 2)), ...imageFiles });
}

// ---------------------------------------------------------------------------
// Reading a backup file
// ---------------------------------------------------------------------------

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Ids are stored in uuid columns, which give them back in lowercase. Only
 * lowercase UUIDs (what the app makes) are accepted, so an id always comes
 * back exactly as it was sent and links by id keep working.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function isUuid(value: unknown): value is string {
  return isString(value) && UUID.test(value);
}

function isUuidList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isUuid);
}

function isOptionalUuid(value: unknown): boolean {
  return value === undefined || isUuid(value);
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || isString(value);
}

/** Timestamps are stored as timestamptz, which keeps whole milliseconds. */
function isTimestamp(value: unknown): value is number {
  return isNumber(value) && Number.isSafeInteger(value);
}

function isLinkRef(value: unknown): value is LinkRef {
  return isObject(value) && (value.kind === 'note' || value.kind === 'map') && isString(value.id);
}

function isCampaign(value: unknown): value is Campaign {
  return (
    isObject(value) &&
    isUuid(value.id) &&
    isString(value.name) &&
    isUuidList(value.favoriteNoteIds) &&
    isUuidList(value.recentNoteIds) &&
    isOptionalUuid(value.activeSessionId)
  );
}

function isNote(value: unknown): value is Note {
  return (
    isObject(value) &&
    isUuid(value.id) &&
    isUuid(value.campaignId) &&
    isString(value.title) &&
    Array.isArray(value.aliases) &&
    value.aliases.every(isString) &&
    TEMPLATE_TYPES.some((template) => template === value.template) &&
    isObject(value.fields) &&
    Object.values(value.fields).every((field) => isString(field) || isLinkRef(field)) &&
    isString(value.body) &&
    isTimestamp(value.createdAt) &&
    isTimestamp(value.updatedAt)
  );
}

function isMap(value: unknown): value is CampaignMap {
  return (
    isObject(value) &&
    isUuid(value.id) &&
    isUuid(value.campaignId) &&
    isString(value.title) &&
    isUuid(value.imageBlobId) &&
    isOptionalUuid(value.primaryParentMapId) &&
    isTimestamp(value.createdAt) &&
    isTimestamp(value.updatedAt)
  );
}

/** Pin coordinates are percentages (invariant 3 in CLAUDE.md). */
function isPercentage(value: unknown): boolean {
  return isNumber(value) && value >= 0 && value <= 100;
}

function isPin(value: unknown): value is Pin {
  const target = isObject(value) ? value.target : undefined;
  const isUrlTarget = isObject(target) && target.kind === 'url' && isString(target.url);
  const isRecordTarget = isLinkRef(target) && isUuid(target.id);
  return (
    isObject(value) &&
    isUuid(value.id) &&
    isUuid(value.mapId) &&
    isPercentage(value.x) &&
    isPercentage(value.y) &&
    (isRecordTarget || isUrlTarget) &&
    isOptionalString(value.label)
  );
}

function isManifestImage(value: unknown): value is ManifestImage {
  return isObject(value) && isUuid(value.id) && isString(value.type) && isString(value.file);
}

function damaged(what: string): BackupFormatError {
  return new BackupFormatError(`This backup is damaged: ${what}.`);
}

/** Checks that `value` is a list whose every item passes `isItem`. */
function listOf<T>(value: unknown, isItem: (item: unknown) => item is T, name: string): T[] {
  if (!Array.isArray(value)) throw damaged(`the list of ${name} is missing`);
  const index = value.findIndex((item) => !isItem(item));
  if (index !== -1) throw damaged(`${name} number ${index + 1} is not valid`);
  return value as T[];
}

/** Keeps only the properties the server stores, so the result is exactly what the database gives back. */
function cleanCampaign({ id, name, favoriteNoteIds, recentNoteIds, activeSessionId }: Campaign): Campaign {
  const campaign: Campaign = { id, name, favoriteNoteIds, recentNoteIds };
  if (activeSessionId !== undefined) campaign.activeSessionId = activeSessionId;
  return campaign;
}

function cleanNote({ id, campaignId, title, aliases, template, fields, body, createdAt, updatedAt }: Note): Note {
  return { id, campaignId, title, aliases, template, fields, body, createdAt, updatedAt };
}

function cleanMap({ id, campaignId, title, imageBlobId, primaryParentMapId, createdAt, updatedAt }: CampaignMap) {
  const map: CampaignMap = { id, campaignId, title, imageBlobId, createdAt, updatedAt };
  if (primaryParentMapId !== undefined) map.primaryParentMapId = primaryParentMapId;
  return map;
}

function cleanPin({ id, mapId, x, y, target, label }: Pin): Pin {
  const pin: Pin = {
    id,
    mapId,
    x,
    y,
    target: target.kind === 'url' ? { kind: 'url', url: target.url } : { kind: target.kind, id: target.id },
  };
  if (label !== undefined) pin.label = label;
  return pin;
}

/** Throws if two records in `records` have the same id. */
function checkUniqueIds(records: { id: string }[], name: string): void {
  const ids = new Set(records.map((record) => record.id));
  if (ids.size !== records.length) throw damaged(`two ${name} have the same id`);
}

/**
 * Unpacks and checks an uploaded backup. Throws a BackupFormatError, with a
 * message for the user, if it isn't a backup this server can store.
 */
export function backupFromZip(bytes: Uint8Array): CampaignBackup {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new BackupFormatError('This file isn’t a zip file.');
  }

  const manifestBytes = files[MANIFEST_FILE];
  if (!manifestBytes) throw new BackupFormatError(`This zip isn’t an AC Notes backup (it has no ${MANIFEST_FILE}).`);
  let manifest: unknown;
  try {
    manifest = JSON.parse(strFromU8(manifestBytes));
  } catch {
    throw damaged(`${MANIFEST_FILE} can’t be read`);
  }

  if (!isObject(manifest) || manifest.format !== BACKUP_FORMAT) {
    throw new BackupFormatError('This zip isn’t an AC Notes backup.');
  }
  if (!isNumber(manifest.version) || manifest.version > BACKUP_VERSION) {
    throw new BackupFormatError('This backup was made by a newer version of AC Notes than the server knows.');
  }
  if (!isCampaign(manifest.campaign)) throw damaged('the campaign is not valid');

  const campaign = cleanCampaign(manifest.campaign);
  const notes = listOf(manifest.notes, isNote, 'notes').map(cleanNote);
  const maps = listOf(manifest.maps, isMap, 'maps').map(cleanMap);
  const pins = listOf(manifest.pins, isPin, 'pins').map(cleanPin);
  const imageEntries = listOf(manifest.images, isManifestImage, 'images');

  if ([...notes, ...maps].some((record) => record.campaignId !== campaign.id)) {
    throw damaged('some notes or maps belong to a different campaign');
  }
  const mapIds = new Set(maps.map((map) => map.id));
  if (pins.some((pin) => !mapIds.has(pin.mapId))) throw damaged('some pins are on maps that aren’t in it');
  checkUniqueIds(notes, 'notes');
  checkUniqueIds(maps, 'maps');
  checkUniqueIds(pins, 'pins');
  checkUniqueIds(imageEntries, 'images');

  const images = imageEntries.map((entry): Image => {
    const data = files[entry.file];
    if (!data) throw damaged(`the image file ${entry.file} is missing`);
    return { id: entry.id, type: entry.type, bytes: data };
  });

  return {
    exportedAt: isString(manifest.exportedAt) ? manifest.exportedAt : '',
    campaign,
    notes,
    maps,
    pins,
    images,
  };
}
