// The server's repository layer: every database query is in this file, except
// for the schema changes in migrate.ts. The routes in app.ts only call these
// functions. Every campaign belongs to an owner (an account), and every
// campaign query is limited to one owner.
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
import { clientSecretMatches, hashClientSecret } from './clientSecret.js';
import { generateToken, hashToken } from './tokens.js';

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
  /** Which of the owner's data keys encrypted it (see the owners table). */
  keyGeneration: number;
  /**
   * When it will be deleted, if it is locked: made with a key that only a recovery code opens now. Until then
   * nothing can replace or delete it. Null if it isn't locked.
   */
  lockedUntil: string | null;
}

/** How much storage backups may take up. */
export interface StorageLimits {
  /** Most bytes one owner's backups may take up together. */
  ownerQuotaBytes: number;
  /** Most bytes all backups on the server may take up together. */
  totalQuotaBytes: number;
  /**
   * Most bytes of records (notes, maps, pins, and the campaign, without the
   * images) one owner's backups may take up together. Records always go to
   * Postgres, which is much smaller than R2.
   */
  ownerRecordsQuotaBytes: number;
  /** Most bytes all backups may keep in Postgres together: the records, and images that aren't in R2. */
  recordsQuotaBytes: number;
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

/** Thrown when something would change backups that are waiting to be deleted. */
export class BackupsLockedError extends Error {
  name = 'BackupsLockedError';
  constructor(deleteAt: Date) {
    super(
      `Your online backups can’t be changed: they’ll be deleted on ${deleteAt.toISOString().slice(0, 10)}, because ` +
        'your password was reset without the recovery code. Enter your recovery code to keep them.',
    );
  }
}

/** Thrown when something would change campaigns made with an old key that is waiting to be deleted. */
export class OldBackupsLockedError extends Error {
  name = 'OldBackupsLockedError';
  constructor(deleteAt: Date, what: 'campaign' | 'account') {
    const date = deleteAt.toISOString().slice(0, 10);
    super(
      what === 'campaign'
        ? `This campaign’s online backup is locked until ${date}, then deleted: it was made before your password ` +
            'was reset without the recovery code. Until then it can’t be replaced or deleted. Enter your old ' +
            'recovery code to keep it and back it up again.'
        : `Some of your online backups are locked until ${date}, then deleted: they were made before your password ` +
            'was reset without the recovery code. Until then they can’t be deleted. Enter your old recovery code ' +
            'to keep them.',
    );
  }
}

/** Thrown when an account's encryption keys aren't in the state a request assumed. */
export class KeyStateError extends Error {
  name = 'KeyStateError';
  constructor() {
    super('Your encryption key has changed since this page opened. Reload the app and try again.');
  }
}

/** Thrown when a recovery proof isn't the account's. */
export class WrongRecoveryCodeError extends Error {
  name = 'WrongRecoveryCodeError';
  constructor() {
    super('That recovery code isn’t right.');
  }
}

/** Thrown when a backup would take the owner past their quota, of everything or of records alone. */
export class QuotaExceededError extends Error {
  name = 'QuotaExceededError';
  constructor(quotaBytes: number, of: 'all' | 'records' = 'all') {
    super(
      of === 'all'
        ? `Your online backups are full (${formatBytes(quotaBytes)}). Delete some backups to make room.`
        : `Your online backups have too much text (${formatBytes(quotaBytes)}, not counting map images). ` +
            'Delete some backups or notes to make room.',
    );
  }
}

/** Thrown when a backup would take the whole server past its storage cap. */
export class ServerFullError extends Error {
  name = 'ServerFullError';
  constructor() {
    super(
      'The backup server is full right now. Your browser’s storage is unaffected. Consider backing it up yourself.',
    );
  }
}

/** Postgres error code for a duplicate primary key or other unique value. */
const UNIQUE_VIOLATION = '23505';

/** A free account: never paid, or its paid time is over. In SQL, on a row of owners. */
const IS_FREE = '(paid_until IS NULL OR paid_until <= now())';

/** An account with no backups waiting to be deleted, under either key. In SQL, on a row of owners. */
const UNLOCKED = '(backups_delete_at IS NULL AND old_backups_delete_at IS NULL)';

/**
 * A campaign made with the old key while that key waits for its recovery code (see the owners table). In SQL, on
 * a campaign `c` and its owner `o`. Nothing may replace or delete it until then.
 */
const OLD_LOCKED = '(o.old_backups_delete_at IS NOT NULL AND c.key_generation < o.key_generation)';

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
// Accounts (owners)
// ---------------------------------------------------------------------------

/** How the app makes a login secret and wrap key from the password. */
export interface PasswordSettings {
  loginSecret: string;
  kdfSalt: string;
  kdfIterations: number;
}

/** A new data key's copies, and the recovery code's proof. */
export interface NewDataKey {
  wrappedDataKey: string;
  recoveryProof: string;
  recoveryWrappedDataKey: string;
}

/** Makes a new account, and returns its id. Throws an AccountTakenError if the username or email is taken. */
export async function createAccount(
  pool: pg.Pool,
  account: { username: string; email: string } & PasswordSettings & NewDataKey,
): Promise<string> {
  const ownerId = randomUUID();
  try {
    await pool.query(
      `INSERT INTO owners (id, username, email, login_hash, kdf_salt, kdf_iterations,
                           wrapped_data_key, recovery_hash, recovery_wrapped_data_key)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        ownerId,
        account.username,
        account.email,
        hashClientSecret(account.loginSecret),
        account.kdfSalt,
        account.kdfIterations,
        account.wrappedDataKey,
        hashClientSecret(account.recoveryProof),
        account.recoveryWrappedDataKey,
      ],
    );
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
  loginHash: Buffer;
  kdfSalt: string;
  kdfIterations: number;
}

/**
 * The account a login form names: by email if `login` has an @ (usernames
 * can't), else by username. Undefined if there is none.
 */
export async function findAccountForLogin(pool: pg.Pool, login: string): Promise<LoginCandidate | undefined> {
  const column = login.includes('@') ? 'email' : 'username';
  const result = await pool.query<{
    id: string;
    username: string;
    email: string;
    login_hash: Buffer;
    kdf_salt: string;
    kdf_iterations: number;
  }>(
    `SELECT id, username, email, login_hash, kdf_salt, kdf_iterations FROM owners WHERE lower(${column}) = lower($1)`,
    [login],
  );
  const [row] = result.rows;
  return (
    row && {
      ownerId: row.id,
      username: row.username,
      email: row.email,
      loginHash: row.login_hash,
      kdfSalt: row.kdf_salt,
      kdfIterations: row.kdf_iterations,
    }
  );
}

/** Whether `loginSecret` is the account's. */
export async function loginSecretMatches(pool: pg.Pool, ownerId: string, loginSecret: string): Promise<boolean> {
  const result = await pool.query<{ login_hash: Buffer }>('SELECT login_hash FROM owners WHERE id = $1', [ownerId]);
  const stored = result.rows[0]?.login_hash;
  return stored !== undefined && clientSecretMatches(loginSecret, stored);
}

export async function markEmailVerified(pool: pg.Pool, ownerId: string): Promise<void> {
  await pool.query('UPDATE owners SET email_verified_at = coalesce(email_verified_at, now()) WHERE id = $1', [ownerId]);
}

/**
 * What can be done with an account's backups, under its newest data key.
 *   ready:  it has a data key, and backs up as usual.
 *   locked: the password was reset without the recovery code. Nothing can
 *           change the backups, and they are deleted at backupsDeleteAt unless
 *           the code turns up first. A paid account holding one key makes a
 *           new one instead (setNewDataKey), and this one becomes its old key.
 *   none:   it has no data key, and no backups the newest key opens. The app
 *           makes a new key.
 * An old key that waits for its own code (oldBackupsDeleteAt) doesn't change this.
 */
export type BackupState = 'ready' | 'locked' | 'none';

function backupState(row: { wrapped_data_key: string | null; backups_delete_at: Date | null }): BackupState {
  if (row.backups_delete_at !== null) return 'locked';
  return row.wrapped_data_key === null ? 'none' : 'ready';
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
  /** Of those, the bytes of records (everything but images), which have their own quota. */
  usedRecordBytes: number;
  campaignCount: number;
  /** The data key, encrypted by the app. The app needs it to decrypt backups on another computer. */
  wrappedDataKey: string | null;
  backupState: BackupState;
  /** When locked backups will be deleted (ISO 8601). */
  backupsDeleteAt: string | null;
  /** Whether the account may store backups: it has one of the free slots (see grantFreeSlots), or is paid. */
  storageGranted: boolean;
  /** The newest data key's number. Backups go under it; each campaign names its key. */
  keyGeneration: number;
  /** The old key (keyGeneration - 1), encrypted by the app with the newest key, once its old code turned up. */
  oldWrappedDataKey: string | null;
  /** When the campaigns of an old key that only its old recovery code opens will be deleted (ISO 8601). */
  oldBackupsDeleteAt: string | null;
  /** Whether the account is paid for: paidUntil is in the future. */
  paid: boolean;
  /** Until when it is paid for (ISO 8601), as stored; null if it never was. */
  paidUntil: string | null;
  /**
   * When this free account will be deleted for having no backups (ISO 8601; see deleteEmptyAccounts), or null
   * while it has some, or is paid.
   */
  accountDeleteAt: string | null;
}

/** The account, with when it will be deleted for having no backups if that is `emptyDeleteDays` after it last had one. */
export async function getAccount(
  pool: pg.Pool,
  ownerId: string,
  emptyDeleteDays: number,
): Promise<Account | undefined> {
  const result = await pool.query<{
    username: string;
    email: string;
    email_verified_at: Date | null;
    created_at: Date;
    used_bytes: number;
    used_record_bytes: number;
    campaign_count: number;
    wrapped_data_key: string | null;
    backups_delete_at: Date | null;
    storage_granted_at: Date | null;
    account_delete_at: Date | null;
    key_generation: number;
    old_wrapped_data_key: string | null;
    old_backups_delete_at: Date | null;
    paid_until: Date | null;
    paid: boolean;
  }>(
    `SELECT o.username, o.email, o.email_verified_at, o.created_at, o.wrapped_data_key, o.backups_delete_at,
            o.storage_granted_at, o.key_generation, o.old_wrapped_data_key, o.old_backups_delete_at, o.paid_until,
            NOT ${IS_FREE} AS paid,
            coalesce(sum(c.size_bytes), 0)::double precision AS used_bytes,
            coalesce(sum(c.record_bytes), 0)::double precision AS used_record_bytes, count(c.id)::int AS campaign_count,
            CASE WHEN count(c.id) = 0 AND ${IS_FREE}
                 THEN o.no_backups_since + $2 * interval '1 day' END AS account_delete_at
     FROM owners o LEFT JOIN campaigns c ON c.owner_id = o.id
     WHERE o.id = $1
     GROUP BY o.id`,
    [ownerId, emptyDeleteDays],
  );
  const [row] = result.rows;
  return (
    row && {
      username: row.username,
      email: row.email,
      emailVerified: row.email_verified_at !== null,
      createdAt: row.created_at.toISOString(),
      usedBytes: row.used_bytes,
      usedRecordBytes: row.used_record_bytes,
      campaignCount: row.campaign_count,
      wrappedDataKey: row.wrapped_data_key,
      backupState: backupState(row),
      backupsDeleteAt: row.backups_delete_at?.toISOString() ?? null,
      storageGranted: row.storage_granted_at !== null || row.paid,
      accountDeleteAt: row.account_delete_at?.toISOString() ?? null,
      keyGeneration: row.key_generation,
      oldWrappedDataKey: row.old_wrapped_data_key,
      oldBackupsDeleteAt: row.old_backups_delete_at?.toISOString() ?? null,
      paid: row.paid,
      paidUntil: row.paid_until?.toISOString() ?? null,
    }
  );
}

/**
 * Deletes an account with all of their backups and sessions. Throws a
 * BackupsLockedError or OldBackupsLockedError while backups are waiting to be
 * deleted: whoever reset the password may not be the account's owner.
 */
export async function deleteOwner(pool: pg.Pool, ownerId: string, store?: ImageStore): Promise<void> {
  const objectKeys = await inRequestTransaction(pool, async (client) => {
    await lockOwner(client, ownerId);
    await requireUnlocked(client, ownerId);
    const old = await client.query<{ old_backups_delete_at: Date | null }>(
      'SELECT old_backups_delete_at FROM owners WHERE id = $1',
      [ownerId],
    );
    const oldDeleteAt = old.rows[0]?.old_backups_delete_at;
    if (oldDeleteAt) throw new OldBackupsLockedError(oldDeleteAt, 'account');
    const keys = await objectKeysWhere(client, 'owner_id = $1', [ownerId]);
    await client.query('DELETE FROM owners WHERE id = $1', [ownerId]);
    return keys;
  });
  if (store) await deleteQuietly(store, objectKeys);
}

/** Sets the login secret and how it was made, on a row the caller has locked. */
async function setPasswordSettings(client: pg.PoolClient, ownerId: string, settings: PasswordSettings) {
  await client.query('UPDATE owners SET login_hash = $2, kdf_salt = $3, kdf_iterations = $4 WHERE id = $1', [
    ownerId,
    hashClientSecret(settings.loginSecret),
    settings.kdfSalt,
    settings.kdfIterations,
  ]);
}

/**
 * Changes the password, and logs out every browser but the one with
 * `keepToken`. `wrappedDataKey` is the data key wrapped for the new password,
 * or null for an account with no such copy. Throws a KeyStateError if that
 * doesn't match the account.
 */
export async function changePassword(
  pool: pg.Pool,
  ownerId: string,
  settings: PasswordSettings,
  wrappedDataKey: string | null,
  keepToken: string,
): Promise<void> {
  await inRequestTransaction(pool, async (client) => {
    await lockOwner(client, ownerId);
    const current = await client.query('SELECT wrapped_data_key FROM owners WHERE id = $1', [ownerId]);
    if ((current.rows[0]?.wrapped_data_key === null) !== (wrappedDataKey === null)) throw new KeyStateError();
    await setPasswordSettings(client, ownerId, settings);
    await client.query('UPDATE owners SET wrapped_data_key = $2 WHERE id = $1', [ownerId, wrappedDataKey]);
    await deleteOtherSessions(client, ownerId, keepToken);
    await client.query("DELETE FROM email_tokens WHERE owner_id = $1 AND purpose = 'reset'", [ownerId]);
  });
}

/**
 * Gives an account with no data key (state none) a new one. A paid account
 * whose backups are locked, and that holds only that one key, gets a new key
 * too: the locked one becomes its old key, which waits for its recovery code
 * with the same date, and its campaigns with it, while new backups go under
 * the new key (key_generation goes up by one). Throws a KeyStateError in any
 * other state: a free account's locked backups wait for the code or the date,
 * and an account never holds more than two keys.
 */
export async function setNewDataKey(pool: pg.Pool, ownerId: string, key: NewDataKey): Promise<void> {
  await inRequestTransaction(pool, async (client) => {
    await lockOwner(client, ownerId);
    const result = await client.query<{
      wrapped_data_key: string | null;
      backups_delete_at: Date | null;
      old_recovery_hash: Buffer | null;
      old_wrapped_data_key: string | null;
      free: boolean;
    }>(
      `SELECT wrapped_data_key, backups_delete_at, old_recovery_hash, old_wrapped_data_key, ${IS_FREE} AS free
       FROM owners WHERE id = $1`,
      [ownerId],
    );
    const [row] = result.rows;
    if (!row || row.wrapped_data_key !== null) throw new KeyStateError();
    if (row.backups_delete_at !== null) {
      if (row.free || row.old_recovery_hash !== null || row.old_wrapped_data_key !== null) throw new KeyStateError();
      await client.query(
        `UPDATE owners SET old_recovery_hash = recovery_hash, old_recovery_wrapped_data_key = recovery_wrapped_data_key,
                           old_backups_delete_at = backups_delete_at, backups_delete_at = NULL,
                           key_generation = key_generation + 1
         WHERE id = $1`,
        [ownerId],
      );
    }
    await client.query(
      'UPDATE owners SET wrapped_data_key = $2, recovery_hash = $3, recovery_wrapped_data_key = $4 WHERE id = $1',
      [ownerId, key.wrappedDataKey, hashClientSecret(key.recoveryProof), key.recoveryWrappedDataKey],
    );
  });
}

/** Replaces the recovery code. Throws a BackupsLockedError or KeyStateError unless the account is ready. */
export async function replaceRecoveryCode(
  pool: pg.Pool,
  ownerId: string,
  recoveryProof: string,
  recoveryWrappedDataKey: string,
): Promise<void> {
  await inRequestTransaction(pool, async (client) => {
    await lockOwner(client, ownerId);
    await requireUnlocked(client, ownerId, true);
    await client.query('UPDATE owners SET recovery_hash = $2, recovery_wrapped_data_key = $3 WHERE id = $1', [
      ownerId,
      hashClientSecret(recoveryProof),
      recoveryWrappedDataKey,
    ]);
  });
}

/** A data key wrapped for a recovery code, and which of the account's keys it is. */
export interface RecoveryWrappedKey {
  recoveryWrappedDataKey: string;
  keyGeneration: number;
  /** Whether it is the old key that waits for its old code, rather than the newest key. */
  oldKey: boolean;
}

/**
 * The data key the recovery proof's code opens: the newest key, or an old key
 * waiting for its old code. Throws a WrongRecoveryCodeError unless the proof is
 * one of the account's.
 */
export async function getRecoveryWrappedKey(
  pool: pg.Pool,
  ownerId: string,
  recoveryProof: string,
): Promise<RecoveryWrappedKey> {
  const result = await pool.query<{
    recovery_hash: Buffer | null;
    recovery_wrapped_data_key: string | null;
    old_recovery_hash: Buffer | null;
    old_recovery_wrapped_data_key: string | null;
    key_generation: number;
  }>(
    `SELECT recovery_hash, recovery_wrapped_data_key, old_recovery_hash, old_recovery_wrapped_data_key, key_generation
     FROM owners WHERE id = $1`,
    [ownerId],
  );
  const [row] = result.rows;
  if (row?.recovery_hash && row.recovery_wrapped_data_key && clientSecretMatches(recoveryProof, row.recovery_hash)) {
    return { recoveryWrappedDataKey: row.recovery_wrapped_data_key, keyGeneration: row.key_generation, oldKey: false };
  }
  if (
    row?.old_recovery_hash &&
    row.old_recovery_wrapped_data_key &&
    clientSecretMatches(recoveryProof, row.old_recovery_hash)
  ) {
    return {
      recoveryWrappedDataKey: row.old_recovery_wrapped_data_key,
      keyGeneration: row.key_generation - 1,
      oldKey: true,
    };
  }
  throw new WrongRecoveryCodeError();
}

/**
 * What cancelling a deletion stores: for the newest key, it wrapped again for
 * the current password; for the old key, it wrapped by the newest key.
 */
export interface CancelKeys {
  wrappedDataKey?: string;
  oldWrappedDataKey?: string;
}

/**
 * Stops the deletion of locked backups. The proof says which: the newest key's
 * code keeps the newest key's backups (`wrappedDataKey`, as for any account),
 * and an old key's code keeps the old key's (`oldWrappedDataKey`, which needs
 * the newest key to be open). The old key is then kept open beside the newest,
 * and its campaigns go on opening with it, so its code is no longer needed.
 *
 * The proof is what makes this safe: the server can't tell a wrapped key from
 * noise, so without it, someone who took over the account could unlock the
 * backups with noise and then delete them. Logs out every browser but the one
 * with `keepToken`. Throws a WrongRecoveryCodeError, or a KeyStateError if
 * nothing is locked or the keys don't fit what the proof opens.
 */
export async function cancelBackupDeletion(
  pool: pg.Pool,
  ownerId: string,
  recoveryProof: string,
  keys: CancelKeys,
  keepToken: string,
): Promise<void> {
  await inRequestTransaction(pool, async (client) => {
    await lockOwner(client, ownerId);
    const result = await client.query<{
      recovery_hash: Buffer | null;
      backups_delete_at: Date | null;
      wrapped_data_key: string | null;
      old_recovery_hash: Buffer | null;
    }>('SELECT recovery_hash, backups_delete_at, wrapped_data_key, old_recovery_hash FROM owners WHERE id = $1', [
      ownerId,
    ]);
    const [row] = result.rows;
    if (!row || (!row.backups_delete_at && !row.old_recovery_hash)) throw new KeyStateError();
    if (row.recovery_hash && clientSecretMatches(recoveryProof, row.recovery_hash)) {
      if (!row.backups_delete_at || keys.wrappedDataKey === undefined) throw new KeyStateError();
      await client.query('UPDATE owners SET wrapped_data_key = $2, backups_delete_at = NULL WHERE id = $1', [
        ownerId,
        keys.wrappedDataKey,
      ]);
    } else if (row.old_recovery_hash && clientSecretMatches(recoveryProof, row.old_recovery_hash)) {
      if (row.wrapped_data_key === null || keys.oldWrappedDataKey === undefined) throw new KeyStateError();
      await client.query(
        `UPDATE owners SET old_wrapped_data_key = $2, old_recovery_hash = NULL, old_recovery_wrapped_data_key = NULL,
                           old_backups_delete_at = NULL
         WHERE id = $1`,
        [ownerId, keys.oldWrappedDataKey],
      );
    } else {
      throw new WrongRecoveryCodeError();
    }
    await deleteOtherSessions(client, ownerId, keepToken);
  });
}

/** How a password reset treats the backups. */
export type ResetKeys =
  /** Keeps them: the proof of the recovery code, and the data key wrapped for the new password. */
  | { kind: 'recovery'; recoveryProof: string; wrappedDataKey: string }
  /** Without the code. They wait to be deleted (see cancelBackupDeletion). */
  | { kind: 'giveUp' };

/**
 * Uses up a reset link: sets the new password, and logs out everywhere. Returns
 * undefined, changing nothing, if the link stopped working. Otherwise returns
 * when the backups will be deleted, if they will. Throws a WrongRecoveryCodeError,
 * changing nothing, so the link can be tried again.
 *
 * Without the code, an account with no backups goes straight to needing a new
 * data key, and one with backups gets a date. Another reset without the code
 * keeps the date, so the wait can't be put off for ever, or used against the owner.
 * This is about the newest key: an old key waiting for its own code keeps
 * waiting, with its own date. (A paid account then makes a new key with
 * setNewDataKey.)
 */
export async function completePasswordReset(
  pool: pg.Pool,
  token: string,
  ownerId: string,
  settings: PasswordSettings,
  keys: ResetKeys,
  deleteAfterDays: number,
): Promise<{ backupsDeleteAt: Date | null } | undefined> {
  return inRequestTransaction(pool, async (client) => {
    await lockOwner(client, ownerId);
    if ((await useEmailToken(client, token, 'reset')) !== ownerId) return undefined;

    if (keys.kind === 'recovery') {
      const stored = await client.query<{ recovery_hash: Buffer | null }>(
        'SELECT recovery_hash FROM owners WHERE id = $1',
        [ownerId],
      );
      const hash = stored.rows[0]?.recovery_hash;
      if (!hash || !clientSecretMatches(keys.recoveryProof, hash)) throw new WrongRecoveryCodeError();
      await client.query('UPDATE owners SET wrapped_data_key = $2, backups_delete_at = NULL WHERE id = $1', [
        ownerId,
        keys.wrappedDataKey,
      ]);
    } else {
      // The newest key's backups: its own, and the old key's if it is open (the newest key opens it). An old key
      // that waits for its own code is left as it is.
      const backups = await client.query(
        `SELECT 1 FROM campaigns c JOIN owners o ON o.id = c.owner_id WHERE c.owner_id = $1 AND NOT ${OLD_LOCKED} LIMIT 1`,
        [ownerId],
      );
      if (backups.rowCount === 0) {
        await client.query(
          `UPDATE owners SET wrapped_data_key = NULL, recovery_hash = NULL, recovery_wrapped_data_key = NULL,
                             backups_delete_at = NULL, old_wrapped_data_key = NULL
           WHERE id = $1`,
          [ownerId],
        );
      } else {
        await client.query(
          `UPDATE owners SET wrapped_data_key = NULL,
                             backups_delete_at = coalesce(backups_delete_at, now() + $2 * interval '1 day')
           WHERE id = $1`,
          [ownerId, deleteAfterDays],
        );
      }
    }
    await setPasswordSettings(client, ownerId, settings);
    // Opening the emailed link proves the address works.
    await client.query('UPDATE owners SET email_verified_at = coalesce(email_verified_at, now()) WHERE id = $1', [
      ownerId,
    ]);
    await deleteOtherSessions(client, ownerId);
    await client.query("DELETE FROM email_tokens WHERE owner_id = $1 AND purpose = 'reset'", [ownerId]);
    const after = await client.query<{ backups_delete_at: Date | null }>(
      'SELECT backups_delete_at FROM owners WHERE id = $1',
      [ownerId],
    );
    return { backupsDeleteAt: after.rows[0]?.backups_delete_at ?? null };
  });
}

/**
 * Deletes the backups whose date has come, with `ownerId`'s only if given.
 * For an old key, that is its campaigns and its recovery copy; the newest key's
 * backups stay. For the newest key, it is everything that key opens (its own
 * campaigns, and an open old key's), and the account then needs a new data
 * key; an old key that still waits for its own code keeps waiting. Returns how
 * many accounts had backups deleted.
 */
export async function purgeDueBackups(pool: pg.Pool, store?: ImageStore, ownerId?: string): Promise<number> {
  const due = await pool.query<{ id: string }>(
    `SELECT id FROM owners WHERE (backups_delete_at <= now() OR old_backups_delete_at <= now())
       AND ($1::uuid IS NULL OR id = $1)`,
    [ownerId ?? null],
  );
  const ownCampaigns = 'SELECT c.id FROM campaigns c JOIN owners o ON o.id = c.owner_id WHERE c.owner_id = $1';
  let purged = 0;
  for (const { id } of due.rows) {
    const objectKeys = await inRequestTransaction(pool, async (client) => {
      await lockOwner(client, id);
      // Checked again under the lock: the recovery code may have turned up just now.
      const still = await client.query<{ old_due: boolean; newest_due: boolean }>(
        `SELECT coalesce(old_backups_delete_at <= now(), false) AS old_due,
                coalesce(backups_delete_at <= now(), false) AS newest_due
         FROM owners WHERE id = $1`,
        [id],
      );
      const [row] = still.rows;
      if (!row || (!row.old_due && !row.newest_due)) return undefined;
      const keys: string[] = [];
      // The old key first: once it is gone, a lock of the newest key that is due takes everything left.
      if (row.old_due) {
        const old = `${ownCampaigns} AND c.key_generation < o.key_generation`;
        keys.push(...(await objectKeysWhere(client, `owner_id = $1 AND campaign_id IN (${old})`, [id])));
        await client.query(`DELETE FROM campaigns WHERE owner_id = $1 AND id IN (${old})`, [id]);
        await client.query(
          `UPDATE owners SET old_recovery_hash = NULL, old_recovery_wrapped_data_key = NULL, old_backups_delete_at = NULL
           WHERE id = $1`,
          [id],
        );
      }
      if (row.newest_due) {
        const waiting = `${ownCampaigns} AND ${OLD_LOCKED}`;
        keys.push(...(await objectKeysWhere(client, `owner_id = $1 AND campaign_id NOT IN (${waiting})`, [id])));
        await client.query(`DELETE FROM campaigns WHERE owner_id = $1 AND id NOT IN (${waiting})`, [id]);
        await client.query(
          `UPDATE owners SET recovery_hash = NULL, recovery_wrapped_data_key = NULL, backups_delete_at = NULL,
                             old_wrapped_data_key = NULL
           WHERE id = $1`,
          [id],
        );
      }
      await client.query('UPDATE owners SET unused_notice_at = NULL WHERE id = $1', [id]);
      await markIfNoBackups(client, id);
      return keys;
    });
    if (objectKeys === undefined) continue;
    purged += 1;
    if (store) await deleteQuietly(store, objectKeys);
  }
  return purged;
}

// ---------------------------------------------------------------------------
// Free slots of online storage
//
// A fixed number of accounts (FREE_SLOTS) get online storage, so every one of
// them can really use its quota. The others wait without storage. A slot is
// given as soon as there is one and a confirmed account waiting, rather than
// on a timer (the free server sleeps) or by holding it for whoever is first in
// line (an account that never comes back would hold up everyone behind it).
// An account keeps its slot until it is deleted.
// ---------------------------------------------------------------------------

/** Key of the advisory lock taken while giving slots, so two requests can't both give the last one. */
const SLOT_LOCK = 4800_2027;

/**
 * Gives free slots to waiting accounts with a confirmed email, those confirmed
 * longest ago first, until no slot or no such account is left. Run wherever
 * the answer may change: on start, when an email is confirmed, and when an
 * account is deleted. Returns how many it gave. Paid accounts store without a
 * slot, so they aren't given one (one they got while free, they keep).
 */
export async function grantFreeSlots(pool: pg.Pool, freeSlots: number): Promise<number> {
  return inRequestTransaction(pool, async (client) => {
    // Taken before the count below, so the count sees every slot given by a request that held the lock earlier.
    await client.query('SELECT pg_advisory_xact_lock($1)', [SLOT_LOCK]);
    const result = await client.query(
      `UPDATE owners SET storage_granted_at = now()
       WHERE id IN (
         SELECT id FROM owners
         WHERE storage_granted_at IS NULL AND email_verified_at IS NOT NULL AND ${IS_FREE}
         ORDER BY email_verified_at, id
         LIMIT greatest(0, $1 - (SELECT count(*) FROM owners WHERE storage_granted_at IS NOT NULL))
       )`,
      [freeSlots],
    );
    return result.rowCount ?? 0;
  });
}

/** How many free slots no account has, never fewer than none (FREE_SLOTS may have been lowered). */
export async function countSlotsLeft(pool: pg.Pool, freeSlots: number): Promise<number> {
  const result = await pool.query<{ used: number }>(
    'SELECT count(*)::int AS used FROM owners WHERE storage_granted_at IS NOT NULL',
  );
  return Math.max(0, freeSlots - (result.rows[0]?.used ?? 0));
}

/** Whether the account may store backups: it has a slot, or is paid. */
export async function hasStorage(pool: pg.Pool, ownerId: string): Promise<boolean> {
  const result = await pool.query(
    `SELECT 1 FROM owners WHERE id = $1 AND (storage_granted_at IS NOT NULL OR NOT ${IS_FREE})`,
    [ownerId],
  );
  return result.rowCount === 1;
}

// ---------------------------------------------------------------------------
// Cleaning up abandoned free accounts (the rules, and their order, are in cleanup.ts)
// ---------------------------------------------------------------------------

/** How long each cleanup rule waits. */
export interface CleanupPeriods {
  /** A free account with no backups is deleted this many days after it last had one (or was made). */
  emptyDeleteDays: number;
  /** A free account with backups that goes unused for this many months is emailed a notice. */
  unusedNoticeMonths: number;
  /** Its backups are cleared this many days after the notice went, unless it is used first. */
  unusedClearDays: number;
}

/** A session's use is written to owners.last_used_at at most this often, so not every request writes. */
const USE_WRITE_INTERVAL = '10 minutes';

/**
 * An account used more recently than this is never deleted for having no backups, so a visit in progress isn't cut
 * short. Longer than USE_WRITE_INTERVAL, which last_used_at may lag by. (An upload cut short anyway leaves no
 * backup: its transaction fails and deletes its R2 objects, or sweepOrphans does.)
 */
const IN_USE_GUARD = '1 hour';

/** Starts the clock of an owner the caller has locked, if it has no backups left. */
async function markIfNoBackups(client: pg.PoolClient, ownerId: string): Promise<void> {
  await client.query(
    `UPDATE owners SET no_backups_since = coalesce(no_backups_since, now())
     WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM campaigns WHERE owner_id = $1)`,
    [ownerId],
  );
}

/**
 * Records a login or other use of the account, which cancels a notice that it
 * went unused. A notice whose days already ran out isn't cancelled: those
 * backups are cleared first, as if the server had been awake to do it.
 */
export async function recordUse(pool: pg.Pool, ownerId: string, clearAfterDays: number, store?: ImageStore) {
  await clearUnusedBackups(pool, clearAfterDays, 1, store, ownerId);
  await pool.query('UPDATE owners SET last_used_at = now(), unused_notice_at = NULL WHERE id = $1', [ownerId]);
}

/**
 * Deletes free accounts that have had no backups for `afterDays` (since sign-up
 * or since their last backup went), and weren't used in the last hour, those
 * waiting longest first, at most `limit`. Returns how many it deleted. Their
 * slots are free then: the caller runs grantFreeSlots.
 */
export async function deleteEmptyAccounts(pool: pg.Pool, afterDays: number, limit: number): Promise<number> {
  const due = `no_backups_since <= now() - $1 * interval '1 day'
     AND last_used_at < now() - interval '${IN_USE_GUARD}'
     AND ${UNLOCKED} AND ${IS_FREE}
     AND NOT EXISTS (SELECT 1 FROM campaigns c WHERE c.owner_id = owners.id)`;
  const found = await pool.query<{ id: string }>(
    `SELECT id FROM owners WHERE ${due} ORDER BY no_backups_since, id LIMIT $2`,
    [afterDays, limit],
  );
  let deleted = 0;
  for (const { id } of found.rows) {
    // Checked again under the owner's lock, which uploads take too, so a backup can't arrive in between.
    const result = await inRequestTransaction(pool, async (client) => {
      await lockOwner(client, id);
      return client.query(`DELETE FROM owners WHERE id = $2 AND ${due}`, [afterDays, id]);
    });
    deleted += result.rowCount ?? 0;
  }
  return deleted;
}

/** A free account to email: it has backups, but went unused. */
export interface UnusedAccount {
  ownerId: string;
  username: string;
  email: string;
  /** When its backups will be cleared, if the notice goes now. */
  clearAt: Date;
}

/**
 * Free accounts with backups that weren't used for `periods.unusedNoticeMonths`
 * and haven't had the notice, unused longest first, at most `limit`. Locked
 * backups are left to their own wait.
 */
export async function findUnusedAccounts(
  pool: pg.Pool,
  periods: CleanupPeriods,
  limit: number,
): Promise<UnusedAccount[]> {
  const result = await pool.query<{ id: string; username: string; email: string; clear_at: Date }>(
    `SELECT id, username, email, now() + $2 * interval '1 day' AS clear_at
     FROM owners
     WHERE unused_notice_at IS NULL AND last_used_at <= now() - make_interval(months => $1)
       AND ${UNLOCKED} AND ${IS_FREE}
       AND EXISTS (SELECT 1 FROM campaigns c WHERE c.owner_id = owners.id)
     ORDER BY last_used_at, id
     LIMIT $3`,
    [periods.unusedNoticeMonths, periods.unusedClearDays, limit],
  );
  return result.rows.map((row) => ({
    ownerId: row.id,
    username: row.username,
    email: row.email,
    clearAt: row.clear_at,
  }));
}

/**
 * Notes that the notice went out, which starts its days. False, changing
 * nothing, if the account was used (or locked) since it was found.
 */
export async function markUnusedNoticeSent(pool: pg.Pool, ownerId: string, unusedNoticeMonths: number) {
  const result = await pool.query(
    `UPDATE owners SET unused_notice_at = now()
     WHERE id = $1 AND unused_notice_at IS NULL AND last_used_at <= now() - make_interval(months => $2)
       AND ${UNLOCKED}`,
    [ownerId, unusedNoticeMonths],
  );
  return result.rowCount === 1;
}

/**
 * Deletes the backups of free accounts whose notice went `afterDays` ago with
 * no use since, those noticed first, at most `limit` (only `ownerId`'s if
 * given). The account stays, with its keys, and its clock for
 * deleteEmptyAccounts starts. Locked backups are left to their own wait.
 * Returns how many accounts' backups it cleared.
 */
export async function clearUnusedBackups(
  pool: pg.Pool,
  afterDays: number,
  limit: number,
  store?: ImageStore,
  ownerId?: string,
): Promise<number> {
  const due = `unused_notice_at <= now() - $1 * interval '1 day' AND last_used_at < unused_notice_at
     AND ${UNLOCKED} AND ${IS_FREE}`;
  const found = await pool.query<{ id: string }>(
    `SELECT id FROM owners WHERE ${due} AND ($2::uuid IS NULL OR id = $2) ORDER BY unused_notice_at, id LIMIT $3`,
    [afterDays, ownerId ?? null, limit],
  );
  let cleared = 0;
  for (const { id } of found.rows) {
    const objectKeys = await inRequestTransaction(pool, async (client) => {
      await lockOwner(client, id);
      // Checked again under the lock (and the row locked against recordUse): it may have been used just now.
      const still = await client.query(`SELECT 1 FROM owners WHERE id = $2 AND ${due} FOR UPDATE`, [afterDays, id]);
      if (still.rowCount === 0) return undefined;
      const keys = await objectKeysWhere(client, 'owner_id = $1', [id]);
      await client.query('DELETE FROM campaigns WHERE owner_id = $1', [id]);
      await client.query(
        'UPDATE owners SET unused_notice_at = NULL, no_backups_since = now(), old_wrapped_data_key = NULL WHERE id = $1',
        [id],
      );
      return keys;
    });
    if (objectKeys === undefined) continue;
    cleared += 1;
    if (store) await deleteQuietly(store, objectKeys);
  }
  return cleared;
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
  /** When the account's backups will be deleted, if they will. */
  backupsDeleteAt: Date | null;
  /** Whether the account may store backups: it has a free slot, or is paid. */
  storageGranted: boolean;
  /** Whether recordUse should run: the last use was written over an hour ago, or a notice is waiting to be cancelled. */
  useIsStale: boolean;
}

/** The session a token belongs to, unless it ran out. Using it counts as using it (it lasts longer). */
export async function findSession(pool: pg.Pool, token: string): Promise<Session | undefined> {
  const result = await pool.query<{
    owner_id: string;
    email_verified_at: Date | null;
    backups_delete_at: Date | null;
    storage_granted: boolean;
    use_is_stale: boolean;
  }>(
    `UPDATE sessions s SET last_used_at = now()
     FROM owners o
     WHERE s.token_hash = $1 AND o.id = s.owner_id AND s.last_used_at >= now() - interval '${SESSION_IDLE_DAYS} days'
     RETURNING s.owner_id, o.email_verified_at, o.backups_delete_at,
               (o.storage_granted_at IS NOT NULL OR NOT ${IS_FREE}) AS storage_granted,
               (o.last_used_at < now() - interval '${USE_WRITE_INTERVAL}' OR o.unused_notice_at IS NOT NULL) AS use_is_stale`,
    [hashToken(token)],
  );
  const [row] = result.rows;
  return (
    row && {
      ownerId: row.owner_id,
      emailVerified: row.email_verified_at !== null,
      backupsDeleteAt: row.backups_delete_at,
      storageGranted: row.storage_granted,
      useIsStale: row.use_is_stale,
    }
  );
}

/** Logs out the browser that has `token`. */
export async function deleteSession(pool: pg.Pool, token: string): Promise<void> {
  await pool.query('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
}

/** Logs the account out everywhere, except the browser with `keepToken` if given. */
async function deleteOtherSessions(client: pg.PoolClient, ownerId: string, keepToken?: string): Promise<void> {
  await client.query('DELETE FROM sessions WHERE owner_id = $1 AND token_hash IS DISTINCT FROM $2', [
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

/** Key of the advisory lock taken while counting emails, so two requests can't both send the last one. */
const EMAIL_LOCK = 4800_2028;

/**
 * Counts an email the server is about to send, unless `perDay` were already
 * sent in the day before `now`; returns whether it may be sent. Kept in the
 * database, not in memory, since the free server restarts often and the
 * relay's daily limit doesn't. Counted before sending, so an email that then
 * fails still counts, as it may have reached the relay.
 */
export async function tryRecordEmail(pool: pg.Pool, now: Date, perDay: number): Promise<boolean> {
  return inRequestTransaction(pool, async (client) => {
    await client.query('SELECT pg_advisory_xact_lock($1)', [EMAIL_LOCK]);
    await client.query("DELETE FROM emails_sent WHERE sent_at <= $1::timestamptz - interval '1 day'", [now]);
    const result = await client.query<{ count: number }>('SELECT count(*)::int AS count FROM emails_sent');
    if ((result.rows[0]?.count ?? 0) >= perDay) return false;
    await client.query('INSERT INTO emails_sent (sent_at) VALUES ($1)', [now]);
    return true;
  });
}

/** The account a link's token is for, without using it up. Undefined if it is unknown, expired, or for another purpose. */
export async function findEmailToken(pool: pg.Pool, token: string, purpose: EmailPurpose): Promise<string | undefined> {
  const result = await pool.query<{ owner_id: string }>(
    'SELECT owner_id FROM email_tokens WHERE token_hash = $1 AND purpose = $2 AND expires_at > now()',
    [hashToken(token), purpose],
  );
  return result.rows[0]?.owner_id;
}

/**
 * Uses up a token from an emailed link: it stops working, and the account it
 * was for is returned. Undefined if it is unknown, used, expired, or for
 * another purpose.
 */
export async function useEmailToken(
  db: pg.Pool | pg.PoolClient,
  token: string,
  purpose: EmailPurpose,
): Promise<string | undefined> {
  const result = await db.query<{ owner_id: string; valid: boolean }>(
    `DELETE FROM email_tokens WHERE token_hash = $1 AND purpose = $2
     RETURNING owner_id, expires_at > now() AS valid`,
    [hashToken(token), purpose],
  );
  const [row] = result.rows;
  return row?.valid ? row.owner_id : undefined;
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
  key_generation: number;
  locked_until: Date | null;
}

// A campaign is locked while the key it names waits for a recovery code: the old key's own date, or else the newest
// key's (which opens an open old key too).
const SUMMARY_QUERY = `
  SELECT c.id, c.name, c.exported_at, c.updated_at, c.size_bytes, c.key_generation,
         CASE WHEN ${OLD_LOCKED} THEN o.old_backups_delete_at ELSE o.backups_delete_at END AS locked_until,
         (SELECT count(*) FROM notes n WHERE n.owner_id = c.owner_id AND n.campaign_id = c.id)::int AS note_count,
         (SELECT count(*) FROM maps m WHERE m.owner_id = c.owner_id AND m.campaign_id = c.id)::int AS map_count
  FROM campaigns c JOIN owners o ON o.id = c.owner_id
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
    keyGeneration: row.key_generation,
    lockedUntil: row.locked_until?.toISOString() ?? null,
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
async function readImage(row: ImageRow & { bytes: Uint8Array | null }, store: ImageStore | undefined): Promise<Image> {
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
    await client.query(`INSERT INTO ${table} (${columns.join(', ')}) VALUES ${placeholders.join(', ')}`, batch.flat());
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
 * Throws a BackupsLockedError if the owner's backups are waiting to be deleted,
 * which must be checked under the owner's lock, so a request already under way
 * can't get past a password reset. With `needsKey`, also throws a KeyStateError
 * if the owner has no data key, since nothing could open what it stored.
 */
async function requireUnlocked(client: pg.PoolClient, ownerId: string, needsKey = false): Promise<void> {
  const result = await client.query<{ backups_delete_at: Date | null; wrapped_data_key: string | null }>(
    'SELECT backups_delete_at, wrapped_data_key FROM owners WHERE id = $1',
    [ownerId],
  );
  const [row] = result.rows;
  if (row?.backups_delete_at) throw new BackupsLockedError(row.backups_delete_at);
  if (needsKey && !row?.wrapped_data_key) throw new KeyStateError();
}

/**
 * Throws an OldBackupsLockedError if the owner's campaign `campaignId` was made
 * with an old key that waits for its recovery code. Checked under the owner's
 * lock, like requireUnlocked.
 */
async function requireCampaignUnlocked(client: pg.PoolClient, ownerId: string, campaignId: string): Promise<void> {
  const result = await client.query<{ old_backups_delete_at: Date }>(
    `SELECT o.old_backups_delete_at FROM campaigns c JOIN owners o ON o.id = c.owner_id
     WHERE c.owner_id = $1 AND c.id = $2 AND ${OLD_LOCKED}`,
    [ownerId, campaignId],
  );
  const [row] = result.rows;
  if (row) throw new OldBackupsLockedError(row.old_backups_delete_at, 'campaign');
}

/**
 * Forgets an open old key once no campaign names it (each was backed up again
 * under the newest key, or deleted), on an owner the caller has locked.
 */
async function dropUnusedOldKey(client: pg.PoolClient, ownerId: string): Promise<void> {
  await client.query(
    `UPDATE owners o SET old_wrapped_data_key = NULL
     WHERE o.id = $1 AND o.old_wrapped_data_key IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM campaigns c WHERE c.owner_id = o.id AND c.key_generation < o.key_generation)`,
    [ownerId],
  );
}

/** How much room a backup takes, in bytes (see the campaigns table). */
interface BackupSize {
  /** Everything, as storedBytes counts it. */
  size: number;
  /** The records alone, without the images. */
  records: number;
  /** What is kept in Postgres: the records, and the images unless they go to the image store. */
  postgres: number;
}

/**
 * Throws a QuotaExceededError or a ServerFullError unless there is room for a
 * backup of `size`, not counting the copy of the campaign it replaces.
 */
async function checkRoom(
  db: pg.Pool | pg.PoolClient,
  ownerId: string,
  campaignId: string,
  size: BackupSize,
  limits: StorageLimits,
): Promise<void> {
  const usage = await db.query<{
    owner_bytes: number;
    owner_record_bytes: number;
    total_bytes: number;
    postgres_bytes: number;
  }>(
    `SELECT coalesce(sum(size_bytes) FILTER (WHERE owner_id = $1), 0)::double precision AS owner_bytes,
            coalesce(sum(record_bytes) FILTER (WHERE owner_id = $1), 0)::double precision AS owner_record_bytes,
            coalesce(sum(size_bytes), 0)::double precision AS total_bytes,
            coalesce(sum(postgres_bytes), 0)::double precision AS postgres_bytes
     FROM campaigns
     WHERE NOT (owner_id = $1 AND id = $2)`,
    [ownerId, campaignId],
  );
  const [row] = usage.rows;
  const ownerBytes = row?.owner_bytes ?? 0;
  const ownerRecordBytes = row?.owner_record_bytes ?? 0;
  const totalBytes = row?.total_bytes ?? 0;
  const postgresBytes = row?.postgres_bytes ?? 0;
  if (ownerBytes + size.size > limits.ownerQuotaBytes) throw new QuotaExceededError(limits.ownerQuotaBytes);
  if (ownerRecordBytes + size.records > limits.ownerRecordsQuotaBytes) {
    throw new QuotaExceededError(limits.ownerRecordsQuotaBytes, 'records');
  }
  if (totalBytes + size.size > limits.totalQuotaBytes) throw new ServerFullError();
  if (postgresBytes + size.postgres > limits.recordsQuotaBytes) throw new ServerFullError();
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
 * for it, a RecordsTakenError if a record's id belongs to another of the
 * owner's campaigns, a BackupsLockedError or KeyStateError if the owner can't
 * back up now, and an OldBackupsLockedError if the stored copy was made with an
 * old key that waits for its code.
 *
 * The backup is filed under the owner's newest key. `keyGeneration`, if given,
 * is the key the app used, and a KeyStateError is thrown unless that is the
 * newest, so a backup is never filed under a key that can't open it. A
 * campaign made with an open old key moves to the newest this way.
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
  keyGeneration?: number,
): Promise<void> {
  const { campaign } = backup;
  const uploadId = randomUUID();
  /** Each image with the name of its object, or null if its bytes go in the table. */
  const images = backup.images.map((image) => ({
    image,
    objectKey: store ? imageObjectKey(ownerId, campaign.id, uploadId, image.id) : null,
  }));
  const newKeys = images.flatMap(({ objectKey }) => (objectKey === null ? [] : [objectKey]));
  const imageBytes = backup.images.reduce((total, image) => total + image.bytes.byteLength, 0);
  const size: BackupSize = {
    size: sizeBytes,
    records: sizeBytes - imageBytes,
    postgres: store ? sizeBytes - imageBytes : sizeBytes,
  };

  let replacedKeys: string[];
  try {
    if (store) {
      // Checked again in the transaction; this only saves uploading images that won't fit.
      await checkRoom(pool, ownerId, campaign.id, size, limits);
      await forEachLimited(images, async ({ image, objectKey }) => {
        if (objectKey !== null) await store.put(objectKey, image.bytes, image.type);
      });
    }
    replacedKeys = await inRequestTransaction(pool, async (client) => {
      // One owner's uploads take turns, so two of them can't both pass the quota check below. (Two
      // owners uploading at once could together go a little over the server-wide cap; it leaves room
      // under the database's real limit for that.)
      await lockOwner(client, ownerId);
      await requireUnlocked(client, ownerId, true);
      const owner = await client.query<{ key_generation: number }>('SELECT key_generation FROM owners WHERE id = $1', [
        ownerId,
      ]);
      const generation = owner.rows[0]?.key_generation ?? 1;
      if (keyGeneration !== undefined && keyGeneration !== generation) throw new KeyStateError();
      await requireCampaignUnlocked(client, ownerId, campaign.id);
      await checkRoom(client, ownerId, campaign.id, size, limits);

      // The objects of the copy being replaced, to delete once this commits.
      const oldKeys = await objectKeysWhere(client, 'owner_id = $1 AND campaign_id = $2', [ownerId, campaign.id]);

      // Its notes, maps, pins, and images go with it (ON DELETE CASCADE).
      await client.query('DELETE FROM campaigns WHERE owner_id = $1 AND id = $2', [ownerId, campaign.id]);

      await client.query(
        `INSERT INTO campaigns (owner_id, id, name, favorite_note_ids, recent_note_ids, active_session_id,
                                exported_at, size_bytes, record_bytes, postgres_bytes, updated_at, key_generation)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now(), $11)`,
        [
          ownerId,
          campaign.id,
          campaign.name,
          campaign.favoriteNoteIds,
          campaign.recentNoteIds,
          campaign.activeSessionId ?? null,
          parseDate(backup.exportedAt),
          size.size,
          size.records,
          size.postgres,
          generation,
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
      await client.query(
        'UPDATE owners SET last_used_at = now(), no_backups_since = NULL, unused_notice_at = NULL WHERE id = $1',
        [ownerId],
      );
      await dropUnusedOldKey(client, ownerId);
      return oldKeys;
    });
  } catch (error) {
    if (store) await deleteQuietly(store, newKeys);
    if (error instanceof pg.DatabaseError && error.code === UNIQUE_VIOLATION) throw new RecordsTakenError();
    throw error;
  }
  if (store) await deleteQuietly(store, replacedKeys);
}

/**
 * Deletes one of the owner's campaigns and everything stored with it. False if
 * they had no such campaign. Throws a BackupsLockedError while their backups
 * are waiting to be deleted, and an OldBackupsLockedError while that campaign's
 * old key is.
 */
export async function deleteCampaign(pool: pg.Pool, ownerId: string, id: string, store?: ImageStore): Promise<boolean> {
  const objectKeys = await inRequestTransaction(pool, async (client) => {
    await lockOwner(client, ownerId);
    await requireUnlocked(client, ownerId);
    await requireCampaignUnlocked(client, ownerId, id);
    const keys = await objectKeysWhere(client, 'owner_id = $1 AND campaign_id = $2', [ownerId, id]);
    const result = await client.query('DELETE FROM campaigns WHERE owner_id = $1 AND id = $2', [ownerId, id]);
    if ((result.rowCount ?? 0) === 0) return undefined;
    await markIfNoBackups(client, ownerId);
    await dropUnusedOldKey(client, ownerId);
    return keys;
  });
  if (objectKeys === undefined) return false;
  if (store) await deleteQuietly(store, objectKeys);
  return true;
}

// ---------------------------------------------------------------------------
// Numbers for the owner (npm run stats)
// ---------------------------------------------------------------------------

/** Counts only: nothing here names an account or holds what anyone wrote. */
export interface ServerStats {
  accounts: number;
  confirmedAccounts: number;
  /** Accounts with a free slot. */
  slotsUsed: number;
  /** Confirmed accounts waiting for a slot. */
  waitingAccounts: number;
  lockedAccounts: number;
  /** Accounts paid for (paid_until in the future), which cleanup skips. */
  paidAccounts: number;
  /** Free accounts with backups, unused long enough to be emailed a notice: those the daily email cap held back. */
  noticeDueAccounts: number;
  /** Free accounts emailed the notice, whose backups will be cleared unless they are used. */
  noticedAccounts: number;
  /** Free accounts with no backups for long enough to be deleted on the next run. */
  deletionDueAccounts: number;
  campaigns: number;
  /** Bytes backups keep in Postgres (see the campaigns table). */
  postgresBytes: number;
  /** Bytes of images backups keep in the image store (R2). */
  imageStoreBytes: number;
  /** Emails sent in the day before `now`. */
  emailsLastDay: number;
  /** The longest time since an account with a slot backed up (or was made, if it never has). */
  oldestLastUsedAt: Date | null;
}

export async function getServerStats(pool: pg.Pool, periods: CleanupPeriods, now = new Date()): Promise<ServerStats> {
  const result = await pool.query<{
    accounts: number;
    confirmed_accounts: number;
    slots_used: number;
    waiting_accounts: number;
    locked_accounts: number;
    paid_accounts: number;
    notice_due_accounts: number;
    noticed_accounts: number;
    deletion_due_accounts: number;
    oldest_last_used_at: Date | null;
    campaigns: number;
    postgres_bytes: number;
    image_store_bytes: number;
    emails_last_day: number;
  }>(
    `SELECT o.*, c.*,
            (SELECT count(*) FROM emails_sent WHERE sent_at > $1::timestamptz - interval '1 day')::int AS emails_last_day
     FROM (SELECT count(*)::int AS accounts,
                  count(*) FILTER (WHERE email_verified_at IS NOT NULL)::int AS confirmed_accounts,
                  count(*) FILTER (WHERE storage_granted_at IS NOT NULL)::int AS slots_used,
                  count(*) FILTER (WHERE storage_granted_at IS NULL AND email_verified_at IS NOT NULL)::int
                    AS waiting_accounts,
                  count(*) FILTER (WHERE NOT ${UNLOCKED})::int AS locked_accounts,
                  count(*) FILTER (WHERE NOT ${IS_FREE})::int AS paid_accounts,
                  count(*) FILTER (WHERE ${IS_FREE} AND ${UNLOCKED} AND unused_notice_at IS NULL
                                     AND last_used_at <= now() - make_interval(months => $2)
                                     AND EXISTS (SELECT 1 FROM campaigns c WHERE c.owner_id = owners.id))::int
                    AS notice_due_accounts,
                  count(*) FILTER (WHERE ${IS_FREE} AND unused_notice_at IS NOT NULL)::int AS noticed_accounts,
                  count(*) FILTER (WHERE ${IS_FREE} AND ${UNLOCKED}
                                     AND no_backups_since <= now() - $3 * interval '1 day'
                                     AND last_used_at < now() - interval '${IN_USE_GUARD}')::int
                    AS deletion_due_accounts,
                  min(last_used_at) FILTER (WHERE storage_granted_at IS NOT NULL) AS oldest_last_used_at
           FROM owners) o,
          (SELECT count(*)::int AS campaigns,
                  coalesce(sum(postgres_bytes), 0)::double precision AS postgres_bytes,
                  coalesce(sum(size_bytes - postgres_bytes), 0)::double precision AS image_store_bytes
           FROM campaigns) c`,
    [now, periods.unusedNoticeMonths, periods.emptyDeleteDays],
  );
  const row = result.rows[0];
  if (!row) throw new Error('The stats query returned no row.');
  return {
    accounts: row.accounts,
    confirmedAccounts: row.confirmed_accounts,
    slotsUsed: row.slots_used,
    waitingAccounts: row.waiting_accounts,
    lockedAccounts: row.locked_accounts,
    paidAccounts: row.paid_accounts,
    noticeDueAccounts: row.notice_due_accounts,
    noticedAccounts: row.noticed_accounts,
    deletionDueAccounts: row.deletion_due_accounts,
    campaigns: row.campaigns,
    postgresBytes: row.postgres_bytes,
    imageStoreBytes: row.image_store_bytes,
    emailsLastDay: row.emails_last_day,
    oldestLastUsedAt: row.oldest_last_used_at,
  };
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
