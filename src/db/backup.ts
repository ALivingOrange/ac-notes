// Campaign backups. A backup is a .zip file holding:
//   campaign.json        the campaign and its notes, maps, and pins, as stored
//   images/<id>.<ext>    one file per image a map or note body uses
// The LinkIndex is left out. It is derived data, so importing derives it again
// from the notes and pins (invariant 2).

import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from 'fflate';
import { imageIdsInBody, mainImageId } from '../lib/noteImages';
import { deleteCampaignRecords } from './campaigns';
import { db } from './database';
import { linksFromNote, linksFromPins, setLinksForSource } from './linkIndex';
import {
  isLinkRef,
  TEMPLATE_TYPES,
  type Campaign,
  type CampaignMap,
  type Note,
  type Pin,
  type StoredImage,
} from './schema';

/** Written into campaign.json, so other zip files can be told apart from backups. */
export const BACKUP_FORMAT = 'ac-notes-campaign';
/**
 * Bump when the layout changes. Backups from a newer version are refused.
 * 2 added the lore template.
 */
export const BACKUP_VERSION = 2;

const MANIFEST_FILE = 'campaign.json';
/** Images (maps' and notes') are the zip's only other files: images/<id>.<ext>. */
const IMAGE_FILE = /^images\/[^/]+$/;

/** Everything in one campaign, as stored. */
export interface CampaignBackup {
  /** When the backup was made (ISO 8601). */
  exportedAt: string;
  campaign: Campaign;
  notes: Note[];
  maps: CampaignMap[];
  pins: Pin[];
  images: StoredImage[];
}

/** One image in campaign.json. The bytes are in `file`. */
interface ManifestImage {
  id: string;
  /** MIME type, e.g. "image/png". */
  type: string;
  file: string;
}

/** The contents of campaign.json. */
interface Manifest extends Omit<CampaignBackup, 'images'> {
  format: typeof BACKUP_FORMAT;
  version: number;
  images: ManifestImage[];
}

/** A problem with a backup file. The message is written for the user. */
export class BackupError extends Error {
  name = 'BackupError';
}

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

function byId(a: { id: string }, b: { id: string }): number {
  return a.id.localeCompare(b.id);
}

/** Reads every record in the campaign, sorted by id so the same data always gives the same file. */
export async function readCampaignBackup(campaignId: string, now = new Date()): Promise<CampaignBackup> {
  return db.transaction('r', db.campaigns, db.notes, db.maps, db.pins, db.images, async () => {
    const campaign = await db.campaigns.get(campaignId);
    if (!campaign) throw new Error(`Campaign not found: ${campaignId}`);
    const notes = await db.notes.where('campaignId').equals(campaignId).toArray();
    const maps = await db.maps.where('campaignId').equals(campaignId).toArray();
    const pins = await db.pins
      .where('mapId')
      .anyOf(maps.map((map) => map.id))
      .toArray();
    // The images the maps, note bodies, and notes' main images use. One that went missing is just left out.
    const usedIds = new Set(maps.map((map) => map.imageBlobId));
    for (const note of notes) {
      for (const imageId of imageIdsInBody(note.body)) usedIds.add(imageId);
      const main = mainImageId(note.fields);
      if (main !== undefined) usedIds.add(main);
    }
    const images = (await db.images.bulkGet([...usedIds])).flatMap((image) =>
      image?.campaignId === campaignId ? [{ id: image.id, blob: image.blob }] : [],
    );
    return {
      exportedAt: now.toISOString(),
      campaign,
      notes: notes.sort(byId),
      maps: maps.sort(byId),
      pins: pins.sort(byId),
      images: images.sort(byId),
    };
  });
}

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

export async function backupToZip(backup: CampaignBackup): Promise<Uint8Array<ArrayBuffer>> {
  const imageFiles: Zippable = {};
  const images: ManifestImage[] = [];
  for (const image of backup.images) {
    const file = `images/${image.id}.${IMAGE_EXTENSIONS[image.blob.type] ?? 'bin'}`;
    imageFiles[file] = [new Uint8Array(await image.blob.arrayBuffer()), { level: imageZipLevel(image.blob.type) }];
    images.push({ id: image.id, type: image.blob.type, file });
  }

  const manifest: Manifest = { format: BACKUP_FORMAT, version: BACKUP_VERSION, ...backup, images };
  return zipSync({ [MANIFEST_FILE]: strToU8(JSON.stringify(manifest, null, 2)), ...imageFiles });
}

/** The whole campaign as the bytes of a .zip file. */
export async function exportCampaign(campaignId: string): Promise<Uint8Array<ArrayBuffer>> {
  return backupToZip(await readCampaignBackup(campaignId));
}

/** "Curse of Strahd!" on 13 Oct 2026 → "curse-of-strahd-2026-10-13.zip" */
export function backupFileName(campaignName: string, date: Date): string {
  const slug = campaignName
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '');
  const day = [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-');
  return `${slug || 'campaign'}-${day}.zip`;
}

// ---------------------------------------------------------------------------
// Reading a backup file
//
// The checks match the online backup server's (server/src/backupFormat.ts), so
// a backup that imports here can also be backed up online. backup.test.ts runs
// the server's reader on this file's output to keep them in step.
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

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isString);
}

function isOptionalString(value: unknown): boolean {
  return value === undefined || isString(value);
}

/**
 * Ids are lowercase UUIDs, as `newId` makes them. The server stores them in
 * uuid columns, which would give other spellings back changed.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function isUuid(value: unknown): value is string {
  return isString(value) && UUID.test(value);
}

function isUuidList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isUuid);
}

function isOptionalUuid(value: unknown): boolean {
  return value === undefined || isUuid(value);
}

/** Timestamps are whole milliseconds (the server's timestamptz keeps no less). */
function isTimestamp(value: unknown): value is number {
  return isNumber(value) && Number.isSafeInteger(value);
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
    isStringList(value.aliases) &&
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

/** Pin coordinates are percentages (invariant 3). */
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

function damaged(what: string): BackupError {
  return new BackupError(`This backup is damaged: ${what}.`);
}

/** Checks that `value` is a list whose every item passes `isItem`. */
function listOf<T>(value: unknown, isItem: (item: unknown) => item is T, name: string): T[] {
  if (!Array.isArray(value)) throw damaged(`the list of ${name} is missing`);
  const index = value.findIndex((item) => !isItem(item));
  if (index !== -1) throw damaged(`${name} number ${index + 1} is not valid`);
  return value as T[];
}

/** Throws if two records in `records` have the same id. (Importing would keep only one of them.) */
function checkUniqueIds(records: { id: string }[], name: string): void {
  const ids = new Set(records.map((record) => record.id));
  if (ids.size !== records.length) throw damaged(`two ${name} have the same id`);
}

/**
 * Unpacks and checks a backup file. Throws a BackupError, with a message for
 * the user, if it isn't a backup this version can import.
 */
export function backupFromZip(bytes: Uint8Array): CampaignBackup {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new BackupError('This file isn’t a zip file.');
  }

  const manifestBytes = files[MANIFEST_FILE];
  if (!manifestBytes)
    throw new BackupError(
      `This zip isn’t an AC Notes backup (it has no ${MANIFEST_FILE}). For external notes, unzip and then see if the importer works.`,
    );
  let manifest: unknown;
  try {
    manifest = JSON.parse(strFromU8(manifestBytes));
  } catch {
    throw damaged(`${MANIFEST_FILE} can’t be read`);
  }

  if (!isObject(manifest) || manifest.format !== BACKUP_FORMAT) {
    throw new BackupError(
      'This zip isn’t an AC Notes backup. For external notes, unzip and then see if the importer works.',
    );
  }
  if (!isNumber(manifest.version) || manifest.version > BACKUP_VERSION) {
    throw new BackupError('This backup was made by a newer version of AC Notes. Update the app, then try again.');
  }
  if (!isCampaign(manifest.campaign)) throw damaged('the campaign is not valid');

  const campaign = manifest.campaign;
  const notes = listOf(manifest.notes, isNote, 'notes');
  const maps = listOf(manifest.maps, isMap, 'maps');
  const pins = listOf(manifest.pins, isPin, 'pins');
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
  if (new Set(imageEntries.map((entry) => entry.file)).size !== imageEntries.length) {
    throw damaged('two images use the same file');
  }

  const images = imageEntries.map((entry): StoredImage => {
    const data = files[entry.file];
    if (!data) throw damaged(`the image file ${entry.file} is missing`);
    return { id: entry.id, blob: new Blob([new Uint8Array(data)], { type: entry.type }) };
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

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------

/**
 * Restores a backup. Records keep their ids, so every link between them keeps
 * working. If this browser already has the campaign, it is replaced as a whole
 * (the UI asks first). The LinkIndex rows for the imported notes and maps are
 * derived again, the same way saving them would.
 *
 * Changes nothing and throws a BackupError if any record in the backup
 * already belongs to a different campaign, so importing never overwrites
 * data outside the campaign being restored.
 */
export async function importCampaign(backup: CampaignBackup): Promise<Campaign> {
  await db.transaction('rw', db.tables, async () => {
    await deleteCampaignRecords(backup.campaign.id);

    // Anything still here with one of the backup's ids belongs to another campaign.
    const taken = [
      ...(await db.notes.bulkGet(backup.notes.map((note) => note.id))),
      ...(await db.maps.bulkGet(backup.maps.map((map) => map.id))),
      ...(await db.pins.bulkGet(backup.pins.map((pin) => pin.id))),
      ...(await db.images.bulkGet(backup.images.map((image) => image.id))),
    ].some((record) => record !== undefined);
    if (taken) {
      throw new BackupError(
        'Some records in this backup already belong to another campaign here, so importing it would overwrite them. ' +
          'Campaign-shared records may be implemented in the future. Emphasis on may.',
      );
    }

    await db.campaigns.put(backup.campaign);
    await db.notes.bulkPut(backup.notes);
    await db.maps.bulkPut(backup.maps);
    await db.pins.bulkPut(backup.pins);
    const addedAt = Date.now();
    await db.images.bulkPut(backup.images.map((image) => ({ ...image, campaignId: backup.campaign.id, addedAt })));

    for (const note of backup.notes) {
      await setLinksForSource('note', note.id, linksFromNote(note));
    }
    for (const map of backup.maps) {
      const pins = backup.pins.filter((pin) => pin.mapId === map.id);
      await setLinksForSource('map', map.id, linksFromPins(pins));
    }
  });
  return backup.campaign;
}
