// Creates and updates the database tables. Safe to run any number of times:
// the server runs it on every start, and the tests run it before they begin.
//
// Each entry of MIGRATIONS changes the schema one step. The database records
// how many have run in schema_version (one row; none means 0), and migrate()
// runs the ones after that, in order, each in its own transaction.
//
// Before adding one, read the rules in server/README.md ("Database
// migrations"). The tests in test/api.test.ts enforce some of them.
//
// The tables mirror the app's data model (see "Data model" in CLAUDE.md), and
// every record belongs to an owner: the account it was uploaded with.
// Records are keyed by (owner_id, id), so two owners can store the same
// records (say, after both imported the same backup file), while ids stay
// unique within one owner, as they are within one browser. Deleting an owner
// deletes its campaigns, and deleting a campaign deletes its notes, maps,
// pins, and images. References that may dangle in the app (favorites, the
// active session, a map's parent, pin targets) have no foreign key, so they
// can dangle here too.

import type pg from 'pg';
import { inTransaction } from './db.js';

/**
 * Key of the advisory lock taken while migrating, so two servers that start
 * at the same time take turns instead of both running a migration.
 */
const MIGRATION_LOCK = 4800_2026;

export const MIGRATIONS: string[] = [
  // 1: the baseline.
  `
  CREATE TABLE owners (
    id                        uuid PRIMARY KEY,
    username                  text NOT NULL,          -- as typed; unique ignoring case
    email                     text NOT NULL,          -- as typed; unique ignoring case
    email_verified_at         timestamptz,            -- null until the confirmation link is opened
    login_hash                bytea NOT NULL,         -- SHA-256 of the login secret; see clientSecret.ts
    kdf_salt                  text NOT NULL,          -- how the app stretches the password; given to whoever logs in
    kdf_iterations            integer NOT NULL,
    -- The data key, encrypted by the app with a key only the app can get from the password. The server can't read
    -- it. Null while the backups are waiting to be deleted (see below) and for an account that needs a new one.
    wrapped_data_key          text,
    recovery_hash             bytea,                  -- SHA-256 of the recovery proof
    recovery_wrapped_data_key text,                   -- the data key, encrypted for the recovery code
    -- Set by a password reset without the recovery code: the backups are deleted at this time, unless the code turns
    -- up first. Until then nothing can replace or delete them.
    backups_delete_at         timestamptz,
    -- The columns above are the newest data key's, and its number is key_generation; each campaign names the one
    -- that encrypted it. A paid account that resets its password without the code gets a new key at once, and the
    -- key before (key_generation - 1) is kept apart as the old key, with its campaigns, in one of two ways:
    --   waiting: only its old recovery code opens it, and its campaigns are deleted at old_backups_delete_at
    --            unless that code turns up first. Until then nothing can replace or delete them.
    --   open:    the old code turned up, and the old key is kept wrapped by the newest key.
    -- So an account holds at most two keys. The old key goes once no campaign uses it.
    key_generation                integer NOT NULL DEFAULT 1 CHECK (key_generation >= 1),
    old_recovery_hash             bytea,      -- SHA-256 of the old recovery code's proof, while the old key waits
    old_recovery_wrapped_data_key text,       -- the old key, encrypted for the old recovery code, while it waits
    old_backups_delete_at         timestamptz, -- when the old key's campaigns are deleted, while it waits
    old_wrapped_data_key          text,       -- the old key, encrypted by the app with the newest key, once open
    -- When the account got one of the free slots of online storage (FREE_SLOTS). Null while it waits for one: it
    -- may log in and restore, but not back up. See grantFreeSlots in db.ts.
    storage_granted_at        timestamptz,
    -- Paid while this is in the future; null (or past) is a free account. Set by hand, for now. Free accounts that
    -- are left unused are cleaned up (cleanup.ts); paid ones never are.
    paid_until                timestamptz,
    created_at                timestamptz NOT NULL DEFAULT now(),
    -- The last login or other use with a session (written at most once an hour), or upload.
    last_used_at              timestamptz NOT NULL DEFAULT now(),
    -- Since when the account has had no backups: sign-up, or when its last one went away. Null while it has some.
    no_backups_since          timestamptz DEFAULT now(),
    -- When the account was emailed that its backups will be cleared because it went unused. Null if it wasn't, or
    -- has been used since.
    unused_notice_at          timestamptz,
    CONSTRAINT owners_recovery_both CHECK ((recovery_hash IS NULL) = (recovery_wrapped_data_key IS NULL)),
    CONSTRAINT owners_key_has_recovery CHECK (wrapped_data_key IS NULL OR recovery_hash IS NOT NULL),
    CONSTRAINT owners_delete_means_locked
      CHECK (backups_delete_at IS NULL OR (wrapped_data_key IS NULL AND recovery_hash IS NOT NULL)),
    -- The same for the old key: its recovery copy comes with its proof, and waits only with a date.
    CONSTRAINT owners_old_recovery_both CHECK ((old_recovery_hash IS NULL) = (old_recovery_wrapped_data_key IS NULL)),
    CONSTRAINT owners_old_delete_means_waiting CHECK ((old_backups_delete_at IS NULL) = (old_recovery_hash IS NULL)),
    -- The old key either waits or is open, and an open one needs the newest key that wraps it.
    CONSTRAINT owners_one_old_key CHECK (old_recovery_hash IS NULL OR old_wrapped_data_key IS NULL),
    CONSTRAINT owners_old_key_needs_key CHECK (old_wrapped_data_key IS NULL OR recovery_hash IS NOT NULL),
    CONSTRAINT owners_old_key_has_generation
      CHECK (key_generation > 1 OR (old_recovery_hash IS NULL AND old_wrapped_data_key IS NULL))
  );
  CREATE UNIQUE INDEX owners_username ON owners (lower(username));
  CREATE UNIQUE INDEX owners_email ON owners (lower(email));

  -- One row per logged-in browser. Only the token's SHA-256 is stored.
  CREATE TABLE sessions (
    token_hash   bytea PRIMARY KEY,
    owner_id     uuid NOT NULL REFERENCES owners (id) ON DELETE CASCADE,
    created_at   timestamptz NOT NULL DEFAULT now(),
    last_used_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX sessions_owner ON sessions (owner_id);

  -- The tokens in emailed links. Each works once, until it expires.
  CREATE TABLE email_tokens (
    token_hash bytea PRIMARY KEY,
    owner_id   uuid NOT NULL REFERENCES owners (id) ON DELETE CASCADE,
    purpose    text NOT NULL CHECK (purpose IN ('verify', 'reset')),
    expires_at timestamptz NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX email_tokens_owner ON email_tokens (owner_id);

  CREATE TABLE campaigns (
    owner_id          uuid NOT NULL REFERENCES owners (id) ON DELETE CASCADE,
    id                uuid NOT NULL,
    name              text NOT NULL,
    favorite_note_ids uuid[] NOT NULL,
    recent_note_ids   uuid[] NOT NULL,       -- most recent first
    active_session_id uuid,                  -- the session note being played, if any
    exported_at       timestamptz,           -- when the app made the backup
    size_bytes        integer NOT NULL,      -- bytes as stored, which quotas count
    record_bytes      integer NOT NULL,      -- of those, the records (everything but the images)
    postgres_bytes    integer NOT NULL,      -- of those, what is kept in Postgres (images in R2 aren't)
    updated_at        timestamptz NOT NULL,  -- when it was uploaded
    key_generation    integer NOT NULL DEFAULT 1, -- the owner's data key that encrypted it (see owners)
    PRIMARY KEY (owner_id, id)
  );

  CREATE TABLE notes (
    owner_id    uuid NOT NULL,
    id          uuid NOT NULL,
    campaign_id uuid NOT NULL,
    title       text NOT NULL,
    aliases     text[] NOT NULL,
    template    text NOT NULL CONSTRAINT notes_template_check
                  CHECK (template IN ('npc', 'location', 'faction', 'item', 'session', 'lore', 'blank')),
    fields      jsonb NOT NULL,              -- field key → encrypted value (see backupFormat.ts)
    body        text NOT NULL,               -- encrypted markdown
    created_at  timestamptz NOT NULL,
    updated_at  timestamptz NOT NULL,
    PRIMARY KEY (owner_id, id),
    FOREIGN KEY (owner_id, campaign_id) REFERENCES campaigns (owner_id, id) ON DELETE CASCADE
  );
  CREATE INDEX notes_campaign ON notes (owner_id, campaign_id);

  CREATE TABLE maps (
    owner_id              uuid NOT NULL,
    id                    uuid NOT NULL,
    campaign_id           uuid NOT NULL,
    title                 text NOT NULL,
    image_id              uuid NOT NULL,     -- the image in the images table (which may be missing)
    primary_parent_map_id uuid,              -- preferred zoom-out target
    created_at            timestamptz NOT NULL,
    updated_at            timestamptz NOT NULL,
    PRIMARY KEY (owner_id, id),
    FOREIGN KEY (owner_id, campaign_id) REFERENCES campaigns (owner_id, id) ON DELETE CASCADE
  );
  CREATE INDEX maps_campaign ON maps (owner_id, campaign_id);

  CREATE TABLE pins (
    owner_id           uuid NOT NULL,
    id                 uuid NOT NULL,
    map_id             uuid NOT NULL,
    -- Percentages of the image size, never pixels.
    x                  double precision NOT NULL CHECK (x BETWEEN 0 AND 100),
    y                  double precision NOT NULL CHECK (y BETWEEN 0 AND 100),
    target_kind        text NOT NULL CHECK (target_kind IN ('note', 'map', 'url')),
    target_id          uuid,                 -- for note and map targets
    target_url         text,                 -- for url targets
    label              text,
    ignore_scroll_zoom boolean NOT NULL DEFAULT false, -- scrolling in never opens this pin
    CHECK (CASE WHEN target_kind = 'url' THEN target_url IS NOT NULL AND target_id IS NULL
                ELSE target_id IS NOT NULL AND target_url IS NULL END),
    PRIMARY KEY (owner_id, id),
    FOREIGN KEY (owner_id, map_id) REFERENCES maps (owner_id, id) ON DELETE CASCADE
  );
  CREATE INDEX pins_map ON pins (owner_id, map_id);

  CREATE TABLE images (
    owner_id    uuid NOT NULL,
    id          uuid NOT NULL,
    campaign_id uuid NOT NULL,
    mime        text NOT NULL,
    bytes       bytea,                       -- the image, if it is kept here
    object_key  text UNIQUE,                 -- its name in R2 (imageStore.ts), if it is kept there
    CONSTRAINT images_bytes_or_object_key CHECK ((bytes IS NULL) <> (object_key IS NULL)),
    PRIMARY KEY (owner_id, id),
    FOREIGN KEY (owner_id, campaign_id) REFERENCES campaigns (owner_id, id) ON DELETE CASCADE
  );
  CREATE INDEX images_campaign ON images (owner_id, campaign_id);

  -- One row per email the server sent in the last day or so, to keep under the relay's daily limit across restarts.
  -- Holds nothing about whom it went to.
  CREATE TABLE emails_sent (
    sent_at timestamptz NOT NULL
  );
  CREATE INDEX emails_sent_at ON emails_sent (sent_at);
  `,
];

/** How many migrations have run on this database. */
async function schemaVersion(client: pg.PoolClient): Promise<number> {
  const result = await client.query<{ version: number }>('SELECT version FROM schema_version');
  return result.rows[0]?.version ?? 0;
}

/**
 * Runs the migrations this database hasn't had yet. Throws, changing nothing,
 * if the database has had more migrations than this server knows: without
 * this, the next migration added would be skipped there without a word.
 */
export async function migrate(pool: pg.Pool): Promise<void> {
  for (const [index, sql] of MIGRATIONS.entries()) {
    const version = index + 1;
    await inTransaction(pool, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK]);
      await client.query('CREATE TABLE IF NOT EXISTS schema_version (version integer NOT NULL)');
      const current = await schemaVersion(client);
      if (current > MIGRATIONS.length) {
        throw new Error(
          `The database is at schema version ${current}, but this server only knows ${MIGRATIONS.length}. ` +
            'Deploy a newer server, or see "Database migrations" in server/README.md.',
        );
      }
      if (current >= version) return;
      await client.query(sql);
      await client.query('DELETE FROM schema_version');
      await client.query('INSERT INTO schema_version (version) VALUES ($1)', [version]);
    });
  }
}

/** The number of the newest migration, which a migrated database is at. */
export const SCHEMA_VERSION = MIGRATIONS.length;
