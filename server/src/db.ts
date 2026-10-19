// The server's repository layer: every database query is in this file. The
// routes in app.ts only call these functions.

import pg from 'pg';
import type { Campaign, CampaignBackup, CampaignMap, Image, Note, Pin, TemplateType } from './backupFormat.js';

export function createPool(connectionString: string): pg.Pool {
  const pool = new pg.Pool({ connectionString });
  // The database may close idle connections (Neon does when it scales to zero). The pool
  // replaces them; without this listener, the 'error' event would crash the server.
  pool.on('error', (error) => console.error('An idle database connection closed:', error.message));
  return pool;
}

/** What the list of cloud backups shows for each campaign. */
export interface CampaignSummary {
  id: string;
  name: string;
  /** When the app made the backup (ISO 8601), or null if it didn't say. */
  exportedAt: string | null;
  /** When it was uploaded (ISO 8601). */
  updatedAt: string;
  /** Size of the uploaded zip. */
  sizeBytes: number;
  noteCount: number;
  mapCount: number;
}

/** Thrown when a backup has records that already belong to another campaign on the server. */
export class RecordsTakenError extends Error {
  name = 'RecordsTakenError';
  constructor() {
    super(
      'Some records in this backup already belong to another campaign on the server, ' +
        'so saving it would overwrite them.',
    );
  }
}

/** Postgres error code for a duplicate primary key. */
const UNIQUE_VIOLATION = '23505';

async function inTransaction<T>(pool: pg.Pool, run: (client: pg.PoolClient) => Promise<T>, begin = 'BEGIN') {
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
         (SELECT count(*) FROM notes n WHERE n.campaign_id = c.id)::int AS note_count,
         (SELECT count(*) FROM maps m WHERE m.campaign_id = c.id)::int AS map_count
  FROM campaigns c`;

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

/** Every stored campaign, sorted by name (case-insensitive). */
export async function listCampaigns(pool: pg.Pool): Promise<CampaignSummary[]> {
  const result = await pool.query<SummaryRow>(`${SUMMARY_QUERY} ORDER BY lower(c.name), c.id`);
  return result.rows.map(toSummary);
}

export async function getCampaignSummary(pool: pg.Pool, id: string): Promise<CampaignSummary | undefined> {
  const result = await pool.query<SummaryRow>(`${SUMMARY_QUERY} WHERE c.id = $1`, [id]);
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
}

interface ImageRow {
  id: string;
  mime: string;
  bytes: Buffer;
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
  return pin;
}

function toImage(row: ImageRow): Image {
  return { id: row.id, type: row.mime, bytes: row.bytes };
}

/**
 * Everything stored for a campaign, or undefined if there is no such campaign.
 * Records are sorted by id, so the same data always gives the same backup.
 */
export async function getCampaignBackup(pool: pg.Pool, id: string): Promise<CampaignBackup | undefined> {
  // One snapshot for all five queries, so an upload that happens meanwhile can't mix old and new rows.
  return inTransaction(
    pool,
    async (client) => {
      const campaigns = await client.query<CampaignRow>('SELECT * FROM campaigns WHERE id = $1', [id]);
      const [campaign] = campaigns.rows;
      if (!campaign) return undefined;

      const notes = await client.query<NoteRow>('SELECT * FROM notes WHERE campaign_id = $1 ORDER BY id', [id]);
      const maps = await client.query<MapRow>('SELECT * FROM maps WHERE campaign_id = $1 ORDER BY id', [id]);
      const pins = await client.query<PinRow>(
        `SELECT pins.* FROM pins JOIN maps ON maps.id = pins.map_id
         WHERE maps.campaign_id = $1 ORDER BY pins.id`,
        [id],
      );
      const images = await client.query<ImageRow>(
        'SELECT id, mime, bytes FROM images WHERE campaign_id = $1 ORDER BY id',
        [id],
      );
      return {
        exportedAt: campaign.exported_at?.toISOString() ?? '',
        campaign: toCampaign(campaign),
        notes: notes.rows.map(toNote),
        maps: maps.rows.map(toMap),
        pins: pins.rows.map(toPin),
        images: images.rows.map(toImage),
      };
    },
    'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY',
  );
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

/**
 * Stores a backup, replacing everything stored for that campaign before.
 * All or nothing: if any part fails, the old copy stays as it was. Throws a
 * RecordsTakenError if a record's id belongs to another campaign.
 */
export async function saveCampaignBackup(pool: pg.Pool, backup: CampaignBackup, sizeBytes: number): Promise<void> {
  const { campaign } = backup;
  try {
    await inTransaction(pool, async (client) => {
      // Two uploads of the same campaign at once take turns instead of failing.
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [campaign.id]);
      // Its notes, maps, pins, and images go with it (ON DELETE CASCADE).
      await client.query('DELETE FROM campaigns WHERE id = $1', [campaign.id]);

      await client.query(
        `INSERT INTO campaigns (id, name, favorite_note_ids, recent_note_ids, active_session_id,
                                exported_at, size_bytes, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, now())`,
        [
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
        ['id', 'campaign_id', 'title', 'aliases', 'template', 'fields', 'body', 'created_at', 'updated_at'],
        backup.notes.map((note) => [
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
        ['id', 'campaign_id', 'title', 'image_id', 'primary_parent_map_id', 'created_at', 'updated_at'],
        backup.maps.map((map) => [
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
        ['id', 'map_id', 'x', 'y', 'target_kind', 'target_id', 'target_url', 'label'],
        backup.pins.map((pin) => [
          pin.id,
          pin.mapId,
          pin.x,
          pin.y,
          pin.target.kind,
          pin.target.kind === 'url' ? null : pin.target.id,
          pin.target.kind === 'url' ? pin.target.url : null,
          pin.label ?? null,
        ]),
      );
      // Images can be large, so each one gets its own query.
      for (const image of backup.images) {
        await client.query('INSERT INTO images (id, campaign_id, mime, bytes) VALUES ($1, $2, $3, $4)', [
          image.id,
          campaign.id,
          image.type,
          image.bytes,
        ]);
      }
    });
  } catch (error) {
    if (error instanceof pg.DatabaseError && error.code === UNIQUE_VIOLATION) throw new RecordsTakenError();
    throw error;
  }
}

/** Deletes a campaign and everything stored with it. Returns false if there was no such campaign. */
export async function deleteCampaign(pool: pg.Pool, id: string): Promise<boolean> {
  const result = await pool.query('DELETE FROM campaigns WHERE id = $1', [id]);
  return (result.rowCount ?? 0) > 0;
}
