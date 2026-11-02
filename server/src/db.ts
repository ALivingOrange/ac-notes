// The server's repository layer: every database query is in this file, except
// for the schema changes in migrate.ts. The routes in app.ts only call these
// functions. Every campaign belongs to an owner (an account), and every
// campaign query is limited to one owner.

import { randomUUID } from 'node:crypto';
import pg from 'pg';
import type { Campaign, CampaignBackup, CampaignMap, Image, Note, Pin, TemplateType } from './backupFormat.js';
import { generateToken, hashToken } from './tokens.js';

export function createPool(connectionString: string): pg.Pool {
  const pool = new pg.Pool({ connectionString });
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
  /** Size of the uploaded zip. */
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

/** Postgres error code for a duplicate primary key. */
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

// ---------------------------------------------------------------------------
// Accounts (owners)
// ---------------------------------------------------------------------------

/** Thrown when another account already has the username or email. */
export class AccountTakenError extends Error {
  name = 'AccountTakenError';
  readonly field: 'username' | 'email';
  constructor(field: 'username' | 'email') {
    super(
      field === 'username'
        ? 'That username is taken. Try another one.'
        : 'An account already uses this email. Log in, or reset your password if you forgot it.',
    );
    this.field = field;
  }
}

/** Makes a new account, and returns its id. Throws an AccountTakenError if the username or email is taken. */
export async function createAccount(
  pool: pg.Pool,
  account: { username: string; email: string; passwordHash: string },
): Promise<string> {
  const ownerId = randomUUID();
  try {
    await pool.query('INSERT INTO owners (id, username, email, password_hash) VALUES ($1, $2, $3, $4)', [
      ownerId,
      account.username,
      account.email,
      account.passwordHash,
    ]);
  } catch (error) {
    if (error instanceof pg.DatabaseError && error.code === UNIQUE_VIOLATION) {
      throw new AccountTakenError(error.constraint === 'owners_username' ? 'username' : 'email');
    }
    throw error;
  }
  return ownerId;
}

export interface LoginCandidate {
  ownerId: string;
  username: string;
  email: string;
  passwordHash: string;
}

/**
 * The account a login form names: by email if `login` has an @ (usernames
 * can't), else by username. Undefined if there is none.
 */
export async function findAccountForLogin(pool: pg.Pool, login: string): Promise<LoginCandidate | undefined> {
  const column = login.includes('@') ? 'email' : 'username';
  const result = await pool.query<{ id: string; username: string; email: string; password_hash: string }>(
    `SELECT id, username, email, password_hash FROM owners WHERE lower(${column}) = lower($1)`,
    [login],
  );
  const [row] = result.rows;
  return row && { ownerId: row.id, username: row.username, email: row.email, passwordHash: row.password_hash };
}

/** The account's stored password hash, or undefined if the account is gone. */
export async function getPasswordHash(pool: pg.Pool, ownerId: string): Promise<string | undefined> {
  const result = await pool.query<{ password_hash: string }>('SELECT password_hash FROM owners WHERE id = $1', [
    ownerId,
  ]);
  return result.rows[0]?.password_hash;
}

export async function setPasswordHash(pool: pg.Pool, ownerId: string, passwordHash: string): Promise<void> {
  await pool.query('UPDATE owners SET password_hash = $2 WHERE id = $1', [ownerId, passwordHash]);
}

export async function markEmailVerified(pool: pg.Pool, ownerId: string): Promise<void> {
  await pool.query('UPDATE owners SET email_verified_at = coalesce(email_verified_at, now()) WHERE id = $1', [
    ownerId,
  ]);
}

/** What the app shows about the logged-in account. */
export interface Account {
  username: string;
  email: string;
  emailVerified: boolean;
  /** When the account was made (ISO 8601). */
  createdAt: string;
  /** Bytes the account's backups take up together. */
  usedBytes: number;
  campaignCount: number;
}

export async function getAccount(pool: pg.Pool, ownerId: string): Promise<Account | undefined> {
  const result = await pool.query<{
    username: string;
    email: string;
    email_verified_at: Date | null;
    created_at: Date;
    used_bytes: number;
    campaign_count: number;
  }>(
    `SELECT o.username, o.email, o.email_verified_at, o.created_at,
            coalesce(sum(c.size_bytes), 0)::double precision AS used_bytes, count(c.id)::int AS campaign_count
     FROM owners o LEFT JOIN campaigns c ON c.owner_id = o.id
     WHERE o.id = $1
     GROUP BY o.id`,
    [ownerId],
  );
  const [row] = result.rows;
  return (
    row && {
      username: row.username,
      email: row.email,
      emailVerified: row.email_verified_at !== null,
      createdAt: row.created_at.toISOString(),
      usedBytes: row.used_bytes,
      campaignCount: row.campaign_count,
    }
  );
}

/** Deletes an account with all of their backups and sessions. */
export async function deleteOwner(pool: pg.Pool, ownerId: string): Promise<void> {
  await pool.query('DELETE FROM owners WHERE id = $1', [ownerId]);
}

// ---------------------------------------------------------------------------
// Sessions
// ---------------------------------------------------------------------------

/** A session ends after this long without being used. */
export const SESSION_IDLE_DAYS = 90;

/** Logs the account in: makes a session, and returns its token. */
export async function createSession(pool: pg.Pool, ownerId: string): Promise<string> {
  const token = generateToken();
  // A good moment to forget this account's sessions that ran out.
  await pool.query(
    `DELETE FROM sessions WHERE owner_id = $1 AND last_used_at < now() - interval '${SESSION_IDLE_DAYS} days'`,
    [ownerId],
  );
  await pool.query('INSERT INTO sessions (token_hash, owner_id) VALUES ($1, $2)', [hashToken(token), ownerId]);
  return token;
}

export interface Session {
  ownerId: string;
  emailVerified: boolean;
}

/** The session a token belongs to, unless it ran out. Using it counts as using it (it lasts longer). */
export async function findSession(pool: pg.Pool, token: string): Promise<Session | undefined> {
  const result = await pool.query<{ owner_id: string; email_verified_at: Date | null }>(
    `UPDATE sessions s SET last_used_at = now()
     FROM owners o
     WHERE s.token_hash = $1 AND o.id = s.owner_id AND s.last_used_at >= now() - interval '${SESSION_IDLE_DAYS} days'
     RETURNING s.owner_id, o.email_verified_at`,
    [hashToken(token)],
  );
  const [row] = result.rows;
  return row && { ownerId: row.owner_id, emailVerified: row.email_verified_at !== null };
}

/** Logs out the browser that has `token`. */
export async function deleteSession(pool: pg.Pool, token: string): Promise<void> {
  await pool.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
}

/** Logs the account out everywhere, except the browser with `keepToken` if given. */
export async function deleteOtherSessions(pool: pg.Pool, ownerId: string, keepToken?: string): Promise<void> {
  await pool.query('DELETE FROM sessions WHERE owner_id = $1 AND token_hash IS DISTINCT FROM $2', [
    ownerId,
    keepToken === undefined ? null : hashToken(keepToken),
  ]);
}

// ---------------------------------------------------------------------------
// Email tokens (the links in confirmation and password reset emails)
// ---------------------------------------------------------------------------

export type EmailPurpose = 'verify' | 'reset';

/** Makes a token for a link that works once, for `lifetimeMinutes`. */
export async function createEmailToken(
  pool: pg.Pool,
  ownerId: string,
  purpose: EmailPurpose,
  lifetimeMinutes: number,
): Promise<string> {
  const token = generateToken();
  await pool.query('DELETE FROM email_tokens WHERE owner_id = $1 AND expires_at < now()', [ownerId]);
  await pool.query(
    `INSERT INTO email_tokens (token_hash, owner_id, purpose, expires_at)
     VALUES ($1, $2, $3, now() + $4 * interval '1 minute')`,
    [hashToken(token), ownerId, purpose, lifetimeMinutes],
  );
  return token;
}

/** How many emails the account was sent in the last hour (each one made a token). */
export async function countRecentEmails(pool: pg.Pool, ownerId: string): Promise<number> {
  const result = await pool.query<{ count: number }>(
    "SELECT count(*)::int AS count FROM email_tokens WHERE owner_id = $1 AND created_at > now() - interval '1 hour'",
    [ownerId],
  );
  return result.rows[0]?.count ?? 0;
}

/**
 * Uses up a token from an emailed link: it stops working, and the account it
 * was for is returned. Undefined if it is unknown, used, expired, or for
 * another purpose.
 */
export async function useEmailToken(pool: pg.Pool, token: string, purpose: EmailPurpose): Promise<string | undefined> {
  const result = await pool.query<{ owner_id: string; valid: boolean }>(
    `DELETE FROM email_tokens WHERE token_hash = $1 AND purpose = $2
     RETURNING owner_id, expires_at > now() AS valid`,
    [hashToken(token), purpose],
  );
  const [row] = result.rows;
  return row?.valid ? row.owner_id : undefined;
}

/** Forgets the account's unused password reset links, so none works after the password changed. */
export async function deleteResetTokens(pool: pg.Pool, ownerId: string): Promise<void> {
  await pool.query("DELETE FROM email_tokens WHERE owner_id = $1 AND purpose = 'reset'", [ownerId]);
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
  if (row.ignore_scroll_zoom) pin.ignoreScrollZoom = true;
  return pin;
}

function toImage(row: ImageRow): Image {
  return { id: row.id, type: row.mime, bytes: row.bytes };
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
): Promise<CampaignBackup | undefined> {
  // One snapshot for all five queries, so an upload that happens meanwhile can't mix old and new rows.
  return inTransaction(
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
        'SELECT id, mime, bytes FROM images WHERE owner_id = $1 AND campaign_id = $2 ORDER BY id',
        params,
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
 * Stores a backup for its owner, replacing everything they stored for that
 * campaign before. All or nothing: if any part fails, the old copy stays as it
 * was. Throws a QuotaExceededError or a ServerFullError if there is no room
 * for it, and a RecordsTakenError if a record's id belongs to another of the
 * owner's campaigns.
 */
export async function saveCampaignBackup(
  pool: pg.Pool,
  ownerId: string,
  backup: CampaignBackup,
  sizeBytes: number,
  limits: StorageLimits,
): Promise<void> {
  const { campaign } = backup;
  try {
    await inTransaction(pool, async (client) => {
      // One owner's uploads take turns, so two of them can't both pass the quota check below. (Two
      // owners uploading at once could together go a little over the server-wide cap; it leaves room
      // under the database's real limit for that.)
      await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [ownerId]);

      // What is stored already, not counting the copy of this campaign that is being replaced.
      const usage = await client.query<{ owner_bytes: number; total_bytes: number }>(
        `SELECT coalesce(sum(size_bytes) FILTER (WHERE owner_id = $1), 0)::double precision AS owner_bytes,
                coalesce(sum(size_bytes), 0)::double precision AS total_bytes
         FROM campaigns
         WHERE NOT (owner_id = $1 AND id = $2)`,
        [ownerId, campaign.id],
      );
      const { owner_bytes: ownerBytes = 0, total_bytes: totalBytes = 0 } = usage.rows[0] ?? {};
      if (ownerBytes + sizeBytes > limits.ownerQuotaBytes) throw new QuotaExceededError(limits.ownerQuotaBytes);
      if (totalBytes + sizeBytes > limits.totalQuotaBytes) throw new ServerFullError();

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
      for (const image of backup.images) {
        await client.query(
          'INSERT INTO images (owner_id, id, campaign_id, mime, bytes) VALUES ($1, $2, $3, $4, $5)',
          [ownerId, image.id, campaign.id, image.type, image.bytes],
        );
      }
      await client.query('UPDATE owners SET last_used_at = now() WHERE id = $1', [ownerId]);
    });
  } catch (error) {
    if (error instanceof pg.DatabaseError && error.code === UNIQUE_VIOLATION) throw new RecordsTakenError();
    throw error;
  }
}

/** Deletes one of the owner's campaigns and everything stored with it. False if they had no such campaign. */
export async function deleteCampaign(pool: pg.Pool, ownerId: string, id: string): Promise<boolean> {
  const result = await pool.query('DELETE FROM campaigns WHERE owner_id = $1 AND id = $2', [ownerId, id]);
  return (result.rowCount ?? 0) > 0;
}
