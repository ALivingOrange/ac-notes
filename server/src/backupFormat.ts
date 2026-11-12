// The campaign backup zip, which is also what the app uploads and downloads:
//   campaign.json        the campaign and its notes, maps, and pins, as stored
//   images/<id>.<ext>    one file per map image
//
// The app writes and reads it in src/db/backup.ts, and this file must stay
// compatible with that one. The server can't import it, because the app's code
// needs Dexie and the browser, so the types and checks are repeated here. If
// the app's data model changes, change both files and BACKUP_VERSION.

import { strFromU8, strToU8, Unzip, UnzipInflate, zipSync, type Zippable } from 'fflate';

/** Written into campaign.json, so other zip files can be told apart from backups. */
export const BACKUP_FORMAT = 'ac-notes-campaign';
/** The newest layout this server understands. 2 added the lore template. */
export const BACKUP_VERSION = 2;

const MANIFEST_FILE = 'campaign.json';
/** Map images are the zip's only other files: images/<id>.<ext>. */
const IMAGE_FILE = /^images\/[^/]+$/;

/**
 * The most a backup may hold once unzipped. A zip can expand to far more than
 * its own size (the upload limit), so this is checked while unzipping.
 */
export const MAX_UNZIPPED_BYTES = 100 * 1024 * 1024;

/**
 * The most campaign.json may hold once unzipped. Parsing JSON takes up to 22
 * times its size in memory (a list of `{}`), and at Render's 512 MB Node stops
 * at a 259 MB heap, which no error handler survives. This leaves room for about
 * 5 MB of notes, once encrypted text and record ids are taken out.
 */
export const MAX_MANIFEST_BYTES = 8 * 1024 * 1024;

/**
 * The most images and records (notes, maps, and pins) one backup may hold. Each
 * image is a write to storage and each record a row, and even an empty one takes
 * only a few bytes of a zip, so without these a small upload could cost a lot of work.
 */
export const MAX_IMAGES = 1000;
export const MAX_RECORDS = 40_000;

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
  ignoreScrollZoom?: true;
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

/** The backup is over one of the limits above. */
export class BackupTooLargeError extends BackupFormatError {
  name = 'BackupTooLargeError';
  constructor(reason = `it unpacks to more than ${MAX_UNZIPPED_BYTES / 1024 / 1024} MB`) {
    super(`This campaign is too large to back up (${reason}).`);
  }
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

/**
 * How hard to compress an image in the zip. Most image formats are compressed
 * already, so they are stored as they are; SVG (including maps drawn in the
 * app) is text and shrinks a lot.
 */
function imageZipLevel(type: string): 0 | 6 {
  return type === 'image/svg+xml' ? 6 : 0;
}

/** The backup as the bytes of a .zip file, laid out the way the app writes it. */
export function backupToZip(backup: CampaignBackup): Uint8Array<ArrayBuffer> {
  const imageFiles: Zippable = {};
  const images: ManifestImage[] = [];
  for (const image of backup.images) {
    const file = `images/${image.id}.${IMAGE_EXTENSIONS[image.type] ?? 'bin'}`;
    imageFiles[file] = [image.bytes, { level: imageZipLevel(image.type) }];
    images.push({ id: image.id, type: image.type, file });
  }

  const manifest: Manifest = { format: BACKUP_FORMAT, version: BACKUP_VERSION, ...backup, images };
  // fflate makes its output in a plain ArrayBuffer; its types don't say so.
  return zipSync({
    [MANIFEST_FILE]: strToU8(JSON.stringify(manifest, null, 2)),
    ...imageFiles,
  }) as Uint8Array<ArrayBuffer>;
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
    isOptionalString(value.label) &&
    (value.ignoreScrollZoom === undefined || value.ignoreScrollZoom === true)
  );
}

function isManifestImage(value: unknown): value is ManifestImage {
  return (
    isObject(value) && isUuid(value.id) && isString(value.type) && isString(value.file) && IMAGE_FILE.test(value.file)
  );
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

function cleanPin({ id, mapId, x, y, target, label, ignoreScrollZoom }: Pin): Pin {
  const pin: Pin = {
    id,
    mapId,
    x,
    y,
    target: target.kind === 'url' ? { kind: 'url', url: target.url } : { kind: target.kind, id: target.id },
  };
  if (label !== undefined) pin.label = label;
  if (ignoreScrollZoom) pin.ignoreScrollZoom = true;
  return pin;
}

/** Throws if two records in `records` have the same id. */
function checkUniqueIds(records: { id: string }[], name: string): void {
  const ids = new Set(records.map((record) => record.id));
  if (ids.size !== records.length) throw damaged(`two ${name} have the same id`);
}

/** How much of the zip is unpacked at a time. Small, so unzipping stops soon after passing the limit. */
const UNZIP_SLICE_BYTES = 16 * 1024;

/**
 * Unzips the backup's files, stopping with a BackupTooLargeError once they add
 * up to more than MAX_UNZIPPED_BYTES, or campaign.json passes MAX_MANIFEST_BYTES. The bytes are counted as they come out,
 * rather than trusting the sizes the zip claims: fflate's unzipSync sizes its
 * output by those, and a zip that claims a small size keeps the server busy
 * inflating data it then throws away. Files a backup doesn't have are
 * skipped without unzipping them.
 */
function unzipBackup(bytes: Uint8Array): Record<string, Uint8Array> {
  const parts = new Map<string, Uint8Array[]>();
  let unzippedBytes = 0;
  let manifestBytes = 0;
  let fileCount = 0;

  const unzip = new Unzip((file) => {
    fileCount += 1;
    if (file.name !== MANIFEST_FILE && !IMAGE_FILE.test(file.name)) return;
    if (parts.has(file.name)) throw damaged(`it has two files named ${file.name}`);
    const fileParts: Uint8Array[] = [];
    parts.set(file.name, fileParts);
    file.ondata = (error, data) => {
      if (error) throw error;
      unzippedBytes += data.length;
      if (unzippedBytes > MAX_UNZIPPED_BYTES) throw new BackupTooLargeError();
      if (file.name === MANIFEST_FILE) {
        manifestBytes += data.length;
        if (manifestBytes > MAX_MANIFEST_BYTES) {
          throw new BackupTooLargeError(
            `its notes and other text unpack to more than ${MAX_MANIFEST_BYTES / 1024 / 1024} MB`,
          );
        }
      }
      fileParts.push(data);
    };
    file.start();
  });
  unzip.register(UnzipInflate);

  try {
    for (let start = 0; start < bytes.length; start += UNZIP_SLICE_BYTES) {
      const end = start + UNZIP_SLICE_BYTES;
      unzip.push(bytes.subarray(start, end), end >= bytes.length);
    }
  } catch (error) {
    if (error instanceof BackupFormatError) throw error;
    throw new BackupFormatError('This file isn’t a zip file.');
  }
  if (fileCount === 0) throw new BackupFormatError('This file isn’t a zip file.');

  const files: Record<string, Uint8Array> = {};
  for (const [name, fileParts] of parts) {
    const file = new Uint8Array(fileParts.reduce((size, part) => size + part.length, 0));
    let offset = 0;
    for (const part of fileParts) {
      file.set(part, offset);
      offset += part.length;
    }
    files[name] = file;
  }
  return files;
}

/**
 * Unpacks and checks an uploaded backup. Throws a BackupFormatError, with a
 * message for the user, if it isn't a backup this server can store (a
 * BackupTooLargeError if it is too large).
 */
export function backupFromZip(bytes: Uint8Array): CampaignBackup {
  const files = unzipBackup(bytes);

  const manifestBytes = files[MANIFEST_FILE];
  if (!manifestBytes)
    throw new BackupFormatError(
      `This zip isn’t an AC Notes backup (it has no ${MANIFEST_FILE}). For external notes, unzip and then see if the importer works.`,
    );
  let manifest: unknown;
  try {
    manifest = JSON.parse(strFromU8(manifestBytes));
  } catch {
    throw damaged(`${MANIFEST_FILE} can’t be read`);
  }

  if (!isObject(manifest) || manifest.format !== BACKUP_FORMAT) {
    throw new BackupFormatError(
      'This zip isn’t an AC Notes backup. For external notes, unzip and then see if the importer works.',
    );
  }
  if (!isNumber(manifest.version) || manifest.version > BACKUP_VERSION) {
    throw new BackupFormatError(
      'This backup was made by a newer version of AC Notes. This shouldn’t ever happen unless the dev screwed up so please yell at them.',
    );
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
  // Shared files would get around MAX_UNZIPPED_BYTES: every entry is stored as its own copy.
  if (new Set(imageEntries.map((entry) => entry.file)).size !== imageEntries.length) {
    throw damaged('two images use the same file');
  }
  if (imageEntries.length > MAX_IMAGES) throw new BackupTooLargeError(`it has more than ${MAX_IMAGES} images`);
  if (notes.length + maps.length + pins.length > MAX_RECORDS) {
    throw new BackupTooLargeError(`it has more than ${MAX_RECORDS} notes, maps, and pins`);
  }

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

/**
 * How many bytes storing the backup takes: its images and its records. This is
 * what quotas count, not the size of the zip, which can be a thousandth of it.
 */
export function storedBytes({ images, ...records }: CampaignBackup): number {
  const imageBytes = images.reduce((total, image) => total + image.bytes.byteLength, 0);
  return imageBytes + strToU8(JSON.stringify(records)).byteLength;
}

// ---------------------------------------------------------------------------
// Encryption
//
// The app encrypts everything the user wrote before uploading it (see
// src/db/backupEncryption.ts in the app), so the server stores only
// ciphertext. The server can't decrypt anything, but it can check that each
// of those texts looks encrypted, so a stale or broken copy of the app never
// gets plain text stored.
// ---------------------------------------------------------------------------

/** How the app's encrypted text starts (src/lib/encryption.ts). */
const CIPHERTEXT_PREFIX = 'e1:';
/**
 * Standard base64, checked together with the length (a multiple of 4). A
 * single character class, because a regex that repeats groups of 4 runs out
 * of stack on texts of a few megabytes.
 */
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/** Whether `value` is "e1:" and base64, the way the app writes encrypted text. */
export function isCiphertext(value: unknown): value is string {
  if (!isString(value) || !value.startsWith(CIPHERTEXT_PREFIX)) return false;
  const base64 = value.slice(CIPHERTEXT_PREFIX.length);
  return base64.length > 0 && base64.length % 4 === 0 && BASE64.test(base64);
}

/** The backup's values that the app encrypts. Field values include links, which are encrypted too. */
function encryptedValues(backup: CampaignBackup): unknown[] {
  return [
    backup.campaign.name,
    ...backup.notes.flatMap((note) => [note.title, ...note.aliases, ...Object.values(note.fields), note.body]),
    ...backup.maps.map((map) => map.title),
    ...backup.pins.flatMap((pin) => [
      ...(pin.target.kind === 'url' ? [pin.target.url] : []),
      ...(pin.label === undefined ? [] : [pin.label]),
    ]),
  ];
}

/**
 * Throws a BackupFormatError unless every value the app encrypts looks
 * encrypted. (Image bytes can't be checked: encrypted bytes look like any
 * other bytes.)
 */
export function checkEncrypted(backup: CampaignBackup): void {
  if (!encryptedValues(backup).every(isCiphertext)) {
    throw new BackupFormatError(
      'This backup isn’t encrypted, so it wasn’t saved. Reload the app to update it, then back up again.',
    );
  }
}
