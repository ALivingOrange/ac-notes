// Creates and updates the database tables. Safe to run any number of times:
// the server runs it on every start, and the tests run it before they begin.
//
// Each entry of MIGRATIONS changes the schema one step. The database records
// how many have run in schema_version (one row; none means 0), and migrate()
// runs the ones after that, in order, each in its own transaction. Never edit
// a migration that has been deployed: add a new one that ALTERs the tables.
//
// The tables mirror the app's data model (see "Data model" in CLAUDE.md), and
// every record belongs to an owner: the backup key it was uploaded with.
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

  // 4: images kept in R2 (imageStore.ts) instead of here. Each image row then
  // holds the object's name instead of the bytes; rows from before keep their
  // bytes until their campaign is backed up again.
  `
  ALTER TABLE images
    ALTER COLUMN bytes DROP NOT NULL,
    ADD COLUMN object_key text UNIQUE,
    ADD CONSTRAINT images_bytes_or_object_key CHECK ((bytes IS NULL) <> (object_key IS NULL));
  `,

  // 5: end-to-end encryption. The app now encrypts what users write before
  // uploading it, and sends a login token instead of the backup key, so the
  // server never sees anything that decrypts it (see loginToken.ts). The
  // backups stored before are plain text, under keys the server saw, so they
  // are deleted with their owners (approved: users back up again with a new
  // key). Their R2 objects are removed by sweepOrphans. From here on,
  // key_hash is the hash of a login token, and wrapped_data_key is the
  // owner's data key, encrypted by the app with a key only the app has.
  `
  DELETE FROM owners;
  ALTER TABLE owners ADD COLUMN wrapped_data_key text NOT NULL;
  `,
];

/** How many migrations have run on this database. */
async function schemaVersion(client: pg.PoolClient): Promise<number> {
  const result = await client.query<{ version: number }>('SELECT version FROM schema_version');
  return result.rows[0]?.version ?? 0;
}

/** Runs the migrations this database hasn't had yet. */
export async function migrate(pool: pg.Pool): Promise<void> {
  for (const [index, sql] of MIGRATIONS.entries()) {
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
