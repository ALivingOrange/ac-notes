// The server's repository layer: every database query is in this file, except
// for the schema changes in migrate.ts. The routes in app.ts only call these
// functions. Every campaign belongs to an owner (a backup key, which the
// server knows only by its login token's hash), and every campaign query is
// limited to one owner.
//
// Image bytes are kept in the images table, or, when the functions are given an
// ImageStore (R2, see imageStore.ts), in the store, with the object's name in
// the table. The store can't take part in a transaction, so the steps are
// ordered so that a failure leaves at worst unused objects (which
// sweepOrphans deletes), never a stored campaign with missing images.

import { randomUUID } from 'node:crypto';
import pg from 'pg';
import type { Campaign, CampaignBackup, CampaignMap, Image, Note, Pin, TemplateType } from './backupFormat.js';
import { forEachLimited, imageObjectKey, MissingImageError, type ImageStore } from './imageStore.js';
import { hashLoginToken } from './loginToken.js';

/** How long a request waits for a database connection, including a sleeping database waking up. */
const CONNECTION_WAIT_MS = 20_000;

export function createPool(connectionString: string): pg.Pool {
  const pool = new pg.Pool({ connectionString, connectionTimeoutMillis: CONNECTION_WAIT_MS });
  // The database may close idle connections (Neon does when it scales to zero). The pool
  // replaces them; without this listener, the 'error' event would crash the server.
  pool.on('error', (error) => console.error('An idle database connection closed:', error.message));
  return pool;
}

/** What the list of online backups shows for each campaign. */
export interface CampaignSummary {
  id: string;
  name: string;
  /** When the app made the backup (ISO 8601), or null if it didn't say. */
  exportedAt: string | null;
  /** When it was uploaded (ISO 8601). */
  updatedAt: string;
  /** Bytes it takes up in storage (see storedBytes). */
  sizeBytes: number;
  noteCount: number;
  mapCount: number;
}

/** How much storage backups may take up. */
export interface StorageLimits {
  /** Most bytes one owner's backups may take up together. */
  ownerQuotaBytes: number;
  /** Most bytes all backups on the server may take up together. */
  totalQuotaBytes: number;
}

/** Thrown when a backup has records that already belong to another of the owner's campaigns. */
export class RecordsTakenError extends Error {
  name = 'RecordsTakenError';
  constructor() {
    super(
      'Some records in this backup already belong to another of your online backups, ' +
        'so saving it would overwrite them.',
    );
  }
}

/** Thrown when a new owner's login token already belongs to an owner. */
export class TokenTakenError extends Error {
  name = 'TokenTakenError';
  constructor() {
    super('This backup key is already in use. Reload the app, then try again.');
  }
}

/** Thrown when a backup would take the owner past their quota. */
export class QuotaExceededError extends Error {
  name = 'QuotaExceededError';
  constructor(quotaBytes: number) {
    super(`Your online backups are full (${formatBytes(quotaBytes)}). Delete some backups to make room.`);
  }
}

/** Thrown when a backup would take the whole server past its storage cap. */
export class ServerFullError extends Error {
  name = 'ServerFullError';
  constructor() {
    super('The backup server is full right now. Your browser’s storage is unaffected. Consider backing it up yourself.');
  }
}

/** Postgres error code for a duplicate primary key or other unique value. */
const UNIQUE_VIOLATION = '23505';

const UNITS = ['B', 'KB', 'MB', 'GB'];

/** 1536 → "1.5 KB", 104_857_600 → "100 MB" (the same as formatBytes in the app). */
function formatBytes(bytes: number): string {
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  const rounded = unit > 0 && value < 10 ? Number(value.toFixed(1)) : Math.round(value);
  return `${rounded} ${UNITS[unit]}`;
}

/** Runs `run` in one transaction: it commits if `run` succeeds, and rolls back if it throws. */
export async function inTransaction<T>(pool: pg.Pool, run: (client: pg.PoolClient) => Promise<T>, begin = 'BEGIN') {
  const client = await pool.connect();
  let brokenConnection: Error | undefined;
  try {
    await client.query(begin);
    const result = await run(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch (rollbackError) {
      // The connection itself failed, so it is closed instead of going back to the pool.
      brokenConnection = rollbackError as Error;
    }
    throw error;
  } finally {
    client.release(brokenConnection);
  }
}

/**
 * Time limits for a request's transaction, so a stuck one gives its connection
 * back. SET LOCAL, not connection settings: a Neon pooled connection refuses
 * those, and SET LOCAL ends with the transaction whichever connection it is on.
 */
const REQUEST_TIME_LIMITS = `
  SET LOCAL lock_timeout = '30s';
  SET LOCAL statement_timeout = '60s';
  SET LOCAL idle_in_transaction_session_timeout = '60s'`;

/** inTransaction, for requests. (Migrations use inTransaction: they may need longer.) */
export function inRequestTransaction<T>(pool: pg.Pool, run: (client: pg.PoolClient) => Promise<T>, begin?: string) {
  return inTransaction(
    pool,
    async (client) => {
      await client.query(REQUEST_TIME_LIMITS);
      return run(client);
    },
    begin,
  );
}

// ---------------------------------------------------------------------------
// Owners (backup keys)
// ---------------------------------------------------------------------------

/**
 * Makes a new owner, known by `loginToken` (only its hash is stored), with the
 * app's encrypted data key. Throws a TokenTakenError if an owner has the token.
 */
export async function createOwner(pool: pg.Pool, loginToken: string, wrappedDataKey: string): Promise<string> {
  const ownerId = randomUUID();
  try {
    await pool.query('INSERT INTO owners (id, key_hash, wrapped_data_key) VALUES ($1, $2, $3)', [
      ownerId,
      hashLoginToken(loginToken),
      wrappedDataKey,
    ]);
  } catch (error) {
    if (error instanceof pg.DatabaseError && error.code === UNIQUE_VIOLATION) throw new TokenTakenError();
    throw error;
  }
  return ownerId;
}

/** The owner of a login token, or undefined if no owner has it. */
export async function findOwner(pool: pg.Pool, loginToken: string): Promise<string | undefined> {
  const result = await pool.query<{ id: string }>('SELECT id FROM owners WHERE key_hash = $1', [
    hashLoginToken(loginToken),
  ]);
  return result.rows[0]?.id;
}

export interface OwnerUsage {
  /** When the key was made (ISO 8601). */
  createdAt: string;
  /** Bytes the owner's backups take up together. */
  usedBytes: number;
  campaignCount: number;
  /** The owner's data key, encrypted by the app. The app needs it to decrypt backups on another computer. */
  wrappedDataKey: string;
}

export async function getOwnerUsage(pool: pg.Pool, ownerId: string): Promise<OwnerUsage | undefined> {
  const result = await pool.query<{
    created_at: Date;
    used_bytes: number;
    campaign_count: number;
    wrapped_data_key: string;
  }>(
    `SELECT o.created_at, o.wrapped_data_key, coalesce(sum(c.size_bytes), 0)::double precision AS used_bytes,
            count(c.id)::int AS campaign_count
     FROM owners o LEFT JOIN campaigns c ON c.owner_id = o.id
     WHERE o.id = $1
     GROUP BY o.id`,
    [ownerId],
  );
  const [row] = result.rows;
  return (
    row && {
      createdAt: row.created_at.toISOString(),
      usedBytes: row.used_bytes,
      campaignCount: row.campaign_count,
      wrappedDataKey: row.wrapped_data_key,
    }
  );
}

/** Deletes an owner with all of their backups, so their key stops working. */
export async function deleteOwner(pool: pg.Pool, ownerId: string, store?: ImageStore): Promise<void> {
  const objectKeys = await inRequestTransaction(pool, async (client) => {
    await lockOwner(client, ownerId);
    const keys = await objectKeysWhere(client, 'owner_id = $1', [ownerId]);
    await client.query('DELETE FROM owners WHERE id = $1', [ownerId]);
    return keys;
  });
  if (store) await deleteQuietly(store, objectKeys);
}

// ---------------------------------------------------------------------------
// Listing
// ---------------------------------------------------------------------------

interface SummaryRow {
  id: string;
  name: string;
  exported_at: Date | null;
  updated_at: Date;
  size_bytes: number;
  note_count: number;
  map_count: number;
}

const SUMMARY_QUERY = `
  SELECT c.id, c.name, c.exported_at, c.updated_at, c.size_bytes,
         (SELECT count(*) FROM notes n WHERE n.owner_id = c.owner_id AND n.campaign_id = c.id)::int AS note_count,
         (SELECT count(*) FROM maps m WHERE m.owner_id = c.owner_id AND m.campaign_id = c.id)::int AS map_count
  FROM campaigns c
  WHERE c.owner_id = $1`;

function toSummary(row: SummaryRow): CampaignSummary {
  return {
    id: row.id,
    name: row.name,
    exportedAt: row.exported_at?.toISOString() ?? null,
    updatedAt: row.updated_at.toISOString(),
    sizeBytes: row.size_bytes,
    noteCount: row.note_count,
    mapCount: row.map_count,
  };
}

/** Every campaign the owner has stored, sorted by name (case-insensitive). */
export async function listCampaigns(pool: pg.Pool, ownerId: string): Promise<CampaignSummary[]> {
  const result = await pool.query<SummaryRow>(`${SUMMARY_QUERY} ORDER BY lower(c.name), c.id`, [ownerId]);
  return result.rows.map(toSummary);
}

export async function getCampaignSummary(
  pool: pg.Pool,
  ownerId: string,
  id: string,
): Promise<CampaignSummary | undefined> {
  const result = await pool.query<SummaryRow>(`${SUMMARY_QUERY} AND c.id = $2`, [ownerId, id]);
  const [row] = result.rows;
  return row && toSummary(row);
}

// ---------------------------------------------------------------------------
// Reading a whole campaign
// ---------------------------------------------------------------------------

interface CampaignRow {
  id: string;
  name: string;
  favorite_note_ids: string[];
  recent_note_ids: string[];
  active_session_id: string | null;
  exported_at: Date | null;
}

interface NoteRow {
  id: string;
  campaign_id: string;
  title: string;
  aliases: string[];
  template: TemplateType;
  fields: Note['fields'];
  body: string;
  created_at: Date;
  updated_at: Date;
}

interface MapRow {
  id: string;
  campaign_id: string;
  title: string;
  image_id: string;
  primary_parent_map_id: string | null;
  created_at: Date;
  updated_at: Date;
}

interface PinRow {
  id: string;
  map_id: string;
  x: number;
  y: number;
  target_kind: 'note' | 'map' | 'url';
  target_id: string | null;
  target_url: string | null;
  label: string | null;
  ignore_scroll_zoom: boolean;
}

interface ImageRow {
  id: string;
  mime: string;
  /** Null when the bytes are in the image store. */
  byte_size: number | null;
  object_key: string | null;
}

// Optional properties are left out when the column is null, as the app does.

function toCampaign(row: CampaignRow): Campaign {
  const campaign: Campaign = {
    id: row.id,
    name: row.name,
    favoriteNoteIds: row.favorite_note_ids,
    recentNoteIds: row.recent_note_ids,
  };
  if (row.active_session_id !== null) campaign.activeSessionId = row.active_session_id;
  return campaign;
}

function toNote(row: NoteRow): Note {
  return {
    id: row.id,
    campaignId: row.campaign_id,
    title: row.title,
    aliases: row.aliases,
    template: row.template,
    fields: row.fields,
    body: row.body,
    createdAt: row.created_at.getTime(),
    updatedAt: row.updated_at.getTime(),
  };
}

function toMap(row: MapRow): CampaignMap {
  const map: CampaignMap = {
    id: row.id,
    campaignId: row.campaign_id,
    title: row.title,
    imageBlobId: row.image_id,
    createdAt: row.created_at.getTime(),
    updatedAt: row.updated_at.getTime(),
  };
  if (row.primary_parent_map_id !== null) map.primaryParentMapId = row.primary_parent_map_id;
  return map;
}

function toPin(row: PinRow): Pin {
  const pin: Pin = {
    id: row.id,
    mapId: row.map_id,
    x: row.x,
    y: row.y,
    target:
      row.target_kind === 'url'
        ? { kind: 'url', url: row.target_url ?? '' }
        : { kind: row.target_kind, id: row.target_id ?? '' },
  };
  if (row.label !== null) pin.label = row.label;
  if (row.ignore_scroll_zoom) pin.ignoreScrollZoom = true;
  return pin;
}

/** How much of an image's bytes to ask Postgres for at a time. */
const IMAGE_CHUNK_BYTES = 1024 * 1024;

/**
 * An image's bytes from its row, a piece at a time. Postgres sends bytes as
 * text at twice their size, and the driver holds a whole answer in memory, so
 * reading a 49 MB image in one query runs a 512 MB server out of memory.
 */
async function readImageBytes(client: pg.PoolClient, ownerId: string, id: string, size: number): Promise<Uint8Array> {
  const bytes = new Uint8Array(size);
  for (let offset = 0; offset < size; offset += IMAGE_CHUNK_BYTES) {
    const result = await client.query<{ chunk: Buffer }>(
      'SELECT substring(bytes FROM $3 FOR $4) AS chunk FROM images WHERE owner_id = $1 AND id = $2',
      [ownerId, id, offset + 1, IMAGE_CHUNK_BYTES],
    );
    const chunk = result.rows[0]?.chunk;
    if (!chunk) throw new Error(`The image ${id} is missing its bytes.`);
    bytes.set(chunk, offset);
  }
  return bytes;
}

/** The image's bytes, already read from its row, or from the store. */
async function readImage(
  row: ImageRow & { bytes: Uint8Array | null },
  store: ImageStore | undefined,
): Promise<Image> {
  if (row.bytes !== null) return { id: row.id, type: row.mime, bytes: row.bytes };
  if (row.object_key === null) throw new Error(`The image ${row.id} has neither bytes nor an object.`);
  if (!store) {
    throw new Error('This backup’s images are in R2, but the server has no R2 settings (see R2_* in .env.example).');
  }
  return { id: row.id, type: row.mime, bytes: await store.get(row.object_key) };
}

/**
 * Everything the owner has stored for a campaign, or undefined if there is no
 * such campaign. Records are sorted by id, so the same data always gives the
 * same backup.
 */
export async function getCampaignBackup(
  pool: pg.Pool,
  ownerId: string,
  id: string,
  store?: ImageStore,
): Promise<CampaignBackup | undefined> {
  try {
    return await readCampaignBackup(pool, ownerId, id, store);
  } catch (error) {
    // An upload that replaced this campaign after its rows were read deletes the images they name. Reading
    // again finds the new copy.
    if (!(error instanceof MissingImageError)) throw error;
    return readCampaignBackup(pool, ownerId, id, store);
  }
}

async function readCampaignBackup(
  pool: pg.Pool,
  ownerId: string,
  id: string,
  store: ImageStore | undefined,
): Promise<CampaignBackup | undefined> {
  // One snapshot for all five queries, so an upload that happens meanwhile can't mix old and new rows.
  const stored = await inRequestTransaction(
    pool,
    async (client) => {
      const params = [ownerId, id];
      const campaigns = await client.query<CampaignRow>(
        'SELECT * FROM campaigns WHERE owner_id = $1 AND id = $2',
        params,
      );
      const [campaign] = campaigns.rows;
      if (!campaign) return undefined;

      const notes = await client.query<NoteRow>(
        'SELECT * FROM notes WHERE owner_id = $1 AND campaign_id = $2 ORDER BY id',
        params,
      );
      const maps = await client.query<MapRow>(
        'SELECT * FROM maps WHERE owner_id = $1 AND campaign_id = $2 ORDER BY id',
        params,
      );
      const pins = await client.query<PinRow>(
        `SELECT pins.* FROM pins JOIN maps ON maps.owner_id = pins.owner_id AND maps.id = pins.map_id
         WHERE maps.owner_id = $1 AND maps.campaign_id = $2 ORDER BY pins.id`,
        params,
      );
      const images = await client.query<ImageRow>(
        `SELECT id, mime, octet_length(bytes) AS byte_size, object_key
         FROM images WHERE owner_id = $1 AND campaign_id = $2 ORDER BY id`,
        params,
      );
      const imageRows = [];
      for (const row of images.rows) {
        const bytes = row.byte_size === null ? null : await readImageBytes(client, ownerId, row.id, row.byte_size);
        imageRows.push({ ...row, bytes });
      }
      return {
        exportedAt: campaign.exported_at?.toISOString() ?? '',
        campaign: toCampaign(campaign),
        notes: notes.rows.map(toNote),
        maps: maps.rows.map(toMap),
        pins: pins.rows.map(toPin),
        imageRows,
      };
    },
    'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY',
  );
  if (!stored) return undefined;

  // Images in the store are fetched after the transaction, so it isn't held open while the store answers.
  const { imageRows, ...records } = stored;
  const images: Image[] = new Array(imageRows.length);
  await forEachLimited([...imageRows.entries()], async ([index, row]) => {
    images[index] = await readImage(row, store);
  });
  return { ...records, images };
}

// ---------------------------------------------------------------------------
// Saving and deleting
// ---------------------------------------------------------------------------

/** Rows per INSERT. Postgres allows at most 65535 parameters in one query. */
const ROWS_PER_INSERT = 500;

/** Inserts `rows` (one value per column, in order) in as few queries as it can. */
async function insertRows(client: pg.PoolClient, table: string, columns: string[], rows: unknown[][]) {
  for (let start = 0; start < rows.length; start += ROWS_PER_INSERT) {
    const batch = rows.slice(start, start + ROWS_PER_INSERT);
    // ($1, $2, $3), ($4, $5, $6), ...
    const placeholders = batch.map(
      (_, row) => `(${columns.map((_, column) => `$${row * columns.length + column + 1}`).join(', ')})`,
    );
    await client.query(
      `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${placeholders.join(', ')}`,
      batch.flat(),
    );
  }
}

function parseDate(iso: string): Date | null {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** Makes the owner's uploads and deletes take turns, until the transaction ends. */
async function lockOwner(client: pg.PoolClient, ownerId: string): Promise<void> {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [ownerId]);
}

/**
 * Throws a QuotaExceededError or a ServerFullError unless there is room for a
 * backup of `sizeBytes`, not counting the copy of the campaign it replaces.
 */
async function checkRoom(
  db: pg.Pool | pg.PoolClient,
  ownerId: string,
  campaignId: string,
  sizeBytes: number,
  limits: StorageLimits,
): Promise<void> {
  const usage = await db.query<{ owner_bytes: number; total_bytes: number }>(
    `SELECT coalesce(sum(size_bytes) FILTER (WHERE owner_id = $1), 0)::double precision AS owner_bytes,
            coalesce(sum(size_bytes), 0)::double precision AS total_bytes
     FROM campaigns
     WHERE NOT (owner_id = $1 AND id = $2)`,
    [ownerId, campaignId],
  );
  const { owner_bytes: ownerBytes = 0, total_bytes: totalBytes = 0 } = usage.rows[0] ?? {};
  if (ownerBytes + sizeBytes > limits.ownerQuotaBytes) throw new QuotaExceededError(limits.ownerQuotaBytes);
  if (totalBytes + sizeBytes > limits.totalQuotaBytes) throw new ServerFullError();
}

/** The store objects named by the image rows that match `where` (in the images table's columns). */
async function objectKeysWhere(client: pg.PoolClient, where: string, params: unknown[]): Promise<string[]> {
  const result = await client.query<{ object_key: string }>(
    `SELECT object_key FROM images WHERE ${where} AND object_key IS NOT NULL`,
    params,
  );
  return result.rows.map((row) => row.object_key);
}

/**
 * Deletes objects that nothing uses any more. If that fails, the backup is
 * still fine, so the error is only logged: sweepOrphans deletes them later.
 */
async function deleteQuietly(store: ImageStore, keys: string[]): Promise<void> {
  try {
    await store.delete(keys);
  } catch (error) {
    console.error('Could not delete unused images from storage (the next sweep will):', error);
  }
}

/**
 * Stores a backup for its owner, replacing everything they stored for that
 * campaign before. All or nothing: if any part fails, the old copy stays as it
 * was. Throws a QuotaExceededError or a ServerFullError if there is no room
 * for it, and a RecordsTakenError if a record's id belongs to another of the
 * owner's campaigns.
 *
 * With a store, the images are uploaded first, under names no row uses yet;
 * the transaction then points the rows at them, and after it commits the old
 * copy's objects are deleted. If anything fails, the new objects are deleted
 * instead.
 */
export async function saveCampaignBackup(
  pool: pg.Pool,
  ownerId: string,
  backup: CampaignBackup,
  sizeBytes: number,
  limits: StorageLimits,
  store?: ImageStore,
): Promise<void> {
  const { campaign } = backup;
  const uploadId = randomUUID();
  /** Each image with the name of its object, or null if its bytes go in the table. */
  const images = backup.images.map((image) => ({
    image,
    objectKey: store ? imageObjectKey(ownerId, campaign.id, uploadId, image.id) : null,
  }));
  const newKeys = images.flatMap(({ objectKey }) => (objectKey === null ? [] : [objectKey]));

  let replacedKeys: string[];
  try {
    if (store) {
      // Checked again in the transaction; this only saves uploading images that won't fit.
      await checkRoom(pool, ownerId, campaign.id, sizeBytes, limits);
      await forEachLimited(images, async ({ image, objectKey }) => {
        if (objectKey !== null) await store.put(objectKey, image.bytes, image.type);
      });
    }
    replacedKeys = await inRequestTransaction(pool, async (client) => {
      // One owner's uploads take turns, so two of them can't both pass the quota check below. (Two
      // owners uploading at once could together go a little over the server-wide cap; it leaves room
      // under the database's real limit for that.)
      await lockOwner(client, ownerId);
      await checkRoom(client, ownerId, campaign.id, sizeBytes, limits);

      // The objects of the copy being replaced, to delete once this commits.
      const oldKeys = await objectKeysWhere(client, 'owner_id = $1 AND campaign_id = $2', [ownerId, campaign.id]);

      // Its notes, maps, pins, and images go with it (ON DELETE CASCADE).
      await client.query('DELETE FROM campaigns WHERE owner_id = $1 AND id = $2', [ownerId, campaign.id]);

      await client.query(
        `INSERT INTO campaigns (owner_id, id, name, favorite_note_ids, recent_note_ids, active_session_id,
                                exported_at, size_bytes, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())`,
        [
          ownerId,
          campaign.id,
          campaign.name,
          campaign.favoriteNoteIds,
          campaign.recentNoteIds,
          campaign.activeSessionId ?? null,
          parseDate(backup.exportedAt),
          sizeBytes,
        ],
      );
      await insertRows(
        client,
        'notes',
        ['owner_id', 'id', 'campaign_id', 'title', 'aliases', 'template', 'fields', 'body', 'created_at', 'updated_at'],
        backup.notes.map((note) => [
          ownerId,
          note.id,
          campaign.id,
          note.title,
          note.aliases,
          note.template,
          note.fields,
          note.body,
          new Date(note.createdAt),
          new Date(note.updatedAt),
        ]),
      );
      await insertRows(
        client,
        'maps',
        ['owner_id', 'id', 'campaign_id', 'title', 'image_id', 'primary_parent_map_id', 'created_at', 'updated_at'],
        backup.maps.map((map) => [
          ownerId,
          map.id,
          campaign.id,
          map.title,
          map.imageBlobId,
          map.primaryParentMapId ?? null,
          new Date(map.createdAt),
          new Date(map.updatedAt),
        ]),
      );
      await insertRows(
        client,
        'pins',
        ['owner_id', 'id', 'map_id', 'x', 'y', 'target_kind', 'target_id', 'target_url', 'label', 'ignore_scroll_zoom'],
        backup.pins.map((pin) => [
          ownerId,
          pin.id,
          pin.mapId,
          pin.x,
          pin.y,
          pin.target.kind,
          pin.target.kind === 'url' ? null : pin.target.id,
          pin.target.kind === 'url' ? pin.target.url : null,
          pin.label ?? null,
          pin.ignoreScrollZoom === true,
        ]),
      );
      // Images can be large, so each one gets its own query.
      for (const { image, objectKey } of images) {
        await client.query(
          'INSERT INTO images (owner_id, id, campaign_id, mime, bytes, object_key) VALUES ($1, $2, $3, $4, $5, $6)',
          [ownerId, image.id, campaign.id, image.type, objectKey === null ? image.bytes : null, objectKey],
        );
      }
      await client.query('UPDATE owners SET last_used_at = now() WHERE id = $1', [ownerId]);
      return oldKeys;
    });
  } catch (error) {
    if (store) await deleteQuietly(store, newKeys);
    if (error instanceof pg.DatabaseError && error.code === UNIQUE_VIOLATION) throw new RecordsTakenError();
    throw error;
  }
  if (store) await deleteQuietly(store, replacedKeys);
}

/** Deletes one of the owner's campaigns and everything stored with it. False if they had no such campaign. */
export async function deleteCampaign(pool: pg.Pool, ownerId: string, id: string, store?: ImageStore): Promise<boolean> {
  const objectKeys = await inRequestTransaction(pool, async (client) => {
    await lockOwner(client, ownerId);
    const keys = await objectKeysWhere(client, 'owner_id = $1 AND campaign_id = $2', [ownerId, id]);
    const result = await client.query('DELETE FROM campaigns WHERE owner_id = $1 AND id = $2', [ownerId, id]);
    return (result.rowCount ?? 0) > 0 ? keys : undefined;
  });
  if (objectKeys === undefined) return false;
  if (store) await deleteQuietly(store, objectKeys);
  return true;
}

// ---------------------------------------------------------------------------
// Cleaning up the image store
// ---------------------------------------------------------------------------

/** Objects younger than this are never swept, so an upload in progress keeps its images. */
export const ORPHAN_MIN_AGE_MS = 60 * 60 * 1000;

/**
 * Deletes the store's objects that no image row names, such as those left by
 * a server that stopped in the middle of an upload. Returns how many it deleted.
 */
export async function sweepOrphans(pool: pg.Pool, store: ImageStore, now = new Date()): Promise<number> {
  // The listing comes first, so any object in it whose row isn't in the query below yet belongs to an
  // upload still in progress, and is too young to sweep.
  const objects = await store.list();
  const result = await pool.query<{ object_key: string }>('SELECT object_key FROM images WHERE object_key IS NOT NULL');
  const used = new Set(result.rows.map((row) => row.object_key));
  const orphans = objects
    .filter(({ key, uploadedAt }) => !used.has(key) && now.getTime() - uploadedAt.getTime() >= ORPHAN_MIN_AGE_MS)
    .map(({ key }) => key);
  await store.delete(orphans);
  return orphans.length;
}
