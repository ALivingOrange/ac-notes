// Creates and updates the database tables. Safe to run any number of times:
// the server runs it on every start, and the tests run it before they begin.
//
// Each entry of MIGRATIONS changes the schema one step. The database records
// how many have run in schema_version (one row; none means 0), and migrate()
// runs the ones after that, in order, each in its own transaction. Never edit
// a migration that has been deployed: add a new one that ALTERs the tables.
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

const MIGRATIONS: string[] = [
  // 1: backup keys. The tables from before versioned migrations had no owners,
  // so they are dropped with their data (approved: those backups may be lost).
  // Later migrations must ALTER tables, never drop them.
  `
  DROP TABLE IF EXISTS pins, notes, maps, images, campaigns CASCADE;

  CREATE TABLE owners (
    id           uuid PRIMARY KEY,
    key_hash     bytea NOT NULL UNIQUE,             -- SHA-256 of the normalized key; the key itself is never stored
    created_at   timestamptz NOT NULL DEFAULT now(),
    last_used_at timestamptz NOT NULL DEFAULT now() -- updated on each upload
  );

  CREATE TABLE campaigns (
    owner_id          uuid NOT NULL REFERENCES owners (id) ON DELETE CASCADE,
    id                uuid NOT NULL,
    name              text NOT NULL,
    favorite_note_ids uuid[] NOT NULL,
    recent_note_ids   uuid[] NOT NULL,       -- most recent first
    active_session_id uuid,                  -- the session note being played, if any
    exported_at       timestamptz,           -- when the app made the backup
    size_bytes        integer NOT NULL,      -- size of the uploaded zip
    updated_at        timestamptz NOT NULL,  -- when it was uploaded
    PRIMARY KEY (owner_id, id)
  );

  CREATE TABLE notes (
    owner_id    uuid NOT NULL,
    id          uuid NOT NULL,
    campaign_id uuid NOT NULL,
    title       text NOT NULL,
    aliases     text[] NOT NULL,
    template    text NOT NULL CHECK (template IN ('npc', 'location', 'faction', 'item', 'session', 'blank')),
    fields      jsonb NOT NULL,              -- field key → text, or a link { "kind": "note" | "map", "id": ... }
    body        text NOT NULL,               -- markdown; wikilinks are stored as [[id:<uuid>|display]]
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
    owner_id    uuid NOT NULL,
    id          uuid NOT NULL,
    map_id      uuid NOT NULL,
    -- Percentages of the image size, never pixels.
    x           double precision NOT NULL CHECK (x BETWEEN 0 AND 100),
    y           double precision NOT NULL CHECK (y BETWEEN 0 AND 100),
    target_kind text NOT NULL CHECK (target_kind IN ('note', 'map', 'url')),
    target_id   uuid,                        -- for note and map targets
    target_url  text,                        -- for url targets
    label       text,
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
    bytes       bytea NOT NULL,
    PRIMARY KEY (owner_id, id),
    FOREIGN KEY (owner_id, campaign_id) REFERENCES campaigns (owner_id, id) ON DELETE CASCADE
  );
  CREATE INDEX images_campaign ON images (owner_id, campaign_id);
  `,

  // 2: the lore template.
  `
  ALTER TABLE notes
    DROP CONSTRAINT notes_template_check,
    ADD CONSTRAINT notes_template_check
      CHECK (template IN ('npc', 'location', 'faction', 'item', 'session', 'lore', 'blank'));
  `,

  // 3: pins that scrolling in never opens.
  `
  ALTER TABLE pins ADD COLUMN ignore_scroll_zoom boolean NOT NULL DEFAULT false;
  `,

  // 4: accounts instead of backup keys. An owner is now an account with a
  // username, email, and password. Backups made with keys have no account to
  // go to, so they are deleted (approved: everyone still has their campaigns
  // in their browser, and backs up again after signing up).
  `
  DELETE FROM owners;
  ALTER TABLE owners
    DROP COLUMN key_hash,
    ADD COLUMN username          text NOT NULL,   -- as typed; unique ignoring case
    ADD COLUMN email             text NOT NULL,   -- as typed; unique ignoring case
    ADD COLUMN password_hash     text NOT NULL,   -- scrypt; see passwords.ts
    ADD COLUMN email_verified_at timestamptz;     -- null until the confirmation link is opened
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
  `,
];

/** How many migrations have run on this database. */
async function schemaVersion(client: pg.PoolClient): Promise<number> {
  const result = await client.query<{ version: number }>('SELECT version FROM schema_version');
  return result.rows[0]?.version ?? 0;
}

/**
 * Runs the migrations this database hasn't had yet, up to `targetVersion`
 * (all of them unless a test wants an older database).
 */
export async function migrate(pool: pg.Pool, targetVersion = MIGRATIONS.length): Promise<void> {
  for (const [index, sql] of MIGRATIONS.slice(0, targetVersion).entries()) {
    const version = index + 1;
    await inTransaction(pool, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK]);
      await client.query('CREATE TABLE IF NOT EXISTS schema_version (version integer NOT NULL)');
      if ((await schemaVersion(client)) >= version) return;
      await client.query(sql);
      await client.query('DELETE FROM schema_version');
      await client.query('INSERT INTO schema_version (version) VALUES ($1)', [version]);
    });
  }
}

/** The number of the newest migration, which a migrated database is at. */
export const SCHEMA_VERSION = MIGRATIONS.length;
