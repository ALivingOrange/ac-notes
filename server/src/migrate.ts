// Creates the database tables. Safe to run any number of times: the server
// runs it on every start, and the tests run it before they begin.
//
// The tables mirror the app's data model (see "Data model" in CLAUDE.md).
// Deleting a campaign deletes its notes, maps, pins, and images with it.
// References that may dangle in the app (favorites, the active session, a
// map's parent, pin targets) have no foreign key, so they can dangle here too.

import type pg from 'pg';

const SCHEMA = `
CREATE TABLE IF NOT EXISTS campaigns (
  id                uuid PRIMARY KEY,
  name              text NOT NULL,
  favorite_note_ids uuid[] NOT NULL,
  recent_note_ids   uuid[] NOT NULL,       -- most recent first
  active_session_id uuid,                  -- the session note being played, if any
  exported_at       timestamptz,           -- when the app made the backup
  size_bytes        integer NOT NULL,      -- size of the uploaded zip
  updated_at        timestamptz NOT NULL   -- when it was uploaded
);

CREATE TABLE IF NOT EXISTS notes (
  id          uuid PRIMARY KEY,
  campaign_id uuid NOT NULL REFERENCES campaigns (id) ON DELETE CASCADE,
  title       text NOT NULL,
  aliases     text[] NOT NULL,
  template    text NOT NULL CHECK (template IN ('npc', 'location', 'faction', 'item', 'session', 'blank')),
  fields      jsonb NOT NULL,              -- field key → text, or a link { "kind": "note" | "map", "id": ... }
  body        text NOT NULL,               -- markdown; wikilinks are stored as [[id:<uuid>|display]]
  created_at  timestamptz NOT NULL,
  updated_at  timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS notes_campaign_id ON notes (campaign_id);

CREATE TABLE IF NOT EXISTS maps (
  id                    uuid PRIMARY KEY,
  campaign_id           uuid NOT NULL REFERENCES campaigns (id) ON DELETE CASCADE,
  title                 text NOT NULL,
  image_id              uuid NOT NULL,     -- the image in the images table (which may be missing)
  primary_parent_map_id uuid,              -- preferred zoom-out target
  created_at            timestamptz NOT NULL,
  updated_at            timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS maps_campaign_id ON maps (campaign_id);

CREATE TABLE IF NOT EXISTS pins (
  id          uuid PRIMARY KEY,
  map_id      uuid NOT NULL REFERENCES maps (id) ON DELETE CASCADE,
  -- Percentages of the image size, never pixels.
  x           double precision NOT NULL CHECK (x BETWEEN 0 AND 100),
  y           double precision NOT NULL CHECK (y BETWEEN 0 AND 100),
  target_kind text NOT NULL CHECK (target_kind IN ('note', 'map', 'url')),
  target_id   uuid,                        -- for note and map targets
  target_url  text,                        -- for url targets
  label       text,
  CHECK (CASE WHEN target_kind = 'url' THEN target_url IS NOT NULL AND target_id IS NULL
              ELSE target_id IS NOT NULL AND target_url IS NULL END)
);
CREATE INDEX IF NOT EXISTS pins_map_id ON pins (map_id);

CREATE TABLE IF NOT EXISTS images (
  id          uuid PRIMARY KEY,
  campaign_id uuid NOT NULL REFERENCES campaigns (id) ON DELETE CASCADE,
  mime        text NOT NULL,
  bytes       bytea NOT NULL
);
CREATE INDEX IF NOT EXISTS images_campaign_id ON images (campaign_id);
`;

export async function migrate(pool: pg.Pool): Promise<void> {
  await pool.query(SCHEMA);
}
