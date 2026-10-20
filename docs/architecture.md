# AC Notes architecture

AC Notes is an offline-first notes app for game masters. Its core values are fast retrieval at the table,
predictable automation, and no sorting busywork. This note explains how the frontend, backend, and database fit
together, and why.

## The pieces

```mermaid
flowchart LR
  subgraph browser["Browser"]
    ui["React UI<br/>src/components/"] --> repo["Repository layer<br/>src/db/"]
    repo --> idb[("IndexedDB via Dexie<br/>campaigns, notes, maps,<br/>pins, images, linkIndex")]
    sw["Service worker<br/>(caches the app)"]
  end
  repo -- "HTTPS + backup key<br/>backup zip" --> api["Hono API<br/>server/src/app.ts"]
  api --> db["Repository layer<br/>server/src/db.ts"]
  db --> pg[("Postgres<br/>owners, campaigns, notes,<br/>maps, pins, images")]
```

| Part | Technology | Hosted on | Code |
|---|---|---|---|
| Frontend | Vite, React, TypeScript, PWA | Vercel (static files) | repo root, `src/` |
| Working copy of the data | IndexedDB (Dexie) | the user's browser | `src/db/` |
| Backend | Node, Hono, TypeScript | Render (web service) | `server/` |
| Database | PostgreSQL | Neon | `server/src/migrate.ts` |
| CI | GitHub Actions | GitHub | `.github/workflows/ci.yml` |

Inside `src/`:

| Folder | What it holds |
|---|---|
| `components/` | React components, by area: `layout/` (sidebar, panels, command palette), `notes/`, `maps/`, `campaigns/` (the Campaigns & backups page), and `common/` (small shared pieces) |
| `hooks/` | React hooks: live data from the repository, autosave, map gestures, preferences |
| `db/` | The repository layer: every read and write of IndexedDB goes through its functions. `schema.ts` holds the data model, `database.ts` the Dexie tables |
| `lib/` | Plain logic with no React or database: wikilinks, automation rules, search, grouping, map math, the Obsidian importer |
| `sample/` | The sample campaign (`seed.ts`) and its map images |
| `styles/` | CSS, one file per part of the screen, imported in order by `styles/index.css` |

## Why the server is a backup, not the main store

At the table, the app has to answer instantly and keep working on a bad connection. So the browser's IndexedDB stays
the **working copy**: every edit autosaves there, and searching, links, and maps never wait for the network. The
server keeps **copies of whole campaigns** in Postgres, which the user pushes and pulls with a button:

- **Back up online** uploads the campaign; the server replaces its copy.
- **Restore** downloads the copy and replaces the campaign in the browser, after asking.

This keeps every rule the app already had. Links are stored by id, so ids are kept exactly as they are, and a backup
restores with every link working. The link index is derived data, so it isn't sent: the app rebuilds it on restore,
the same way it does after importing a file. Automation is unchanged, because the server never changes the data it
stores.

The trade-off is that there is no merging: the last backup wins. For one game master with one campaign per device,
that's predictable and easy to explain. Real-time sync with conflict handling would be the next step, and the
repository layers on both sides are where it would go.

## One format for files and the network

The app could already export a campaign to a .zip file (`campaign.json` plus one file per map image) and import it
again. The network uses **exactly that file**:

```mermaid
sequenceDiagram
  actor DM as Game master
  participant App as App (browser)
  participant API as Server
  participant PG as Postgres

  DM->>App: Back up online
  App->>App: exportCampaign() → zip
  opt the first time: no backup key yet
    App->>API: POST /api/owners
    API->>PG: insert owner (SHA-256 of the new key)
    API-->>App: { key } (kept in localStorage; the user is asked to save it)
  end
  App->>API: PUT /api/campaigns/:id (zip, Bearer key)
  API->>PG: find the owner by the key's hash
  API->>API: backupFromZip(): unzip and check every record
  API->>PG: one transaction: check the quotas, delete the owner's old copy, insert campaign, notes, maps, pins, images
  API-->>App: summary (notes, maps, size)

  DM->>App: Restore
  App->>API: GET /api/campaigns/:id (Bearer key)
  API->>PG: read the owner's rows for the campaign (one snapshot)
  API->>API: backupToZip()
  API-->>App: zip
  App->>App: backupFromZip() → ask before replacing → importCampaign() (rebuilds the link index)
```

Reusing the format meant the backup code the app already had tests for became the client half of the API. The
server checks uploads as strictly as the app checks imported files, so bad data never reaches the database.

## Database schema

The tables mirror the app's data model (the "Data model" section of `CLAUDE.md`), with real columns rather than one
JSON blob, so the data can be queried and the database enforces the rules it can.

Every record belongs to an **owner**, the backup key it was uploaded with, and record tables are keyed by
`(owner_id, id)`. Ids are unique within one owner, as they are within one browser, but two owners can hold the same
records (for example, after both imported the same backup file).

```mermaid
erDiagram
  owners ||--o{ campaigns : "owns"
  campaigns ||--o{ notes : "has"
  campaigns ||--o{ maps : "has"
  campaigns ||--o{ images : "has"
  maps ||--o{ pins : "has"

  owners {
    uuid id PK
    bytea key_hash UK "SHA-256 of the backup key"
    timestamptz created_at
    timestamptz last_used_at
  }
  campaigns {
    uuid owner_id PK, FK
    uuid id PK
    text name
    uuid_array favorite_note_ids
    uuid_array recent_note_ids
    uuid active_session_id
    timestamptz exported_at
    int size_bytes
    timestamptz updated_at
  }
  notes {
    uuid owner_id PK, FK
    uuid id PK
    uuid campaign_id FK
    text title
    text_array aliases
    text template "npc, location, faction, item, session, lore, blank"
    jsonb fields "text or a link per field"
    text body "markdown"
    timestamptz created_at
    timestamptz updated_at
  }
  maps {
    uuid owner_id PK, FK
    uuid id PK
    uuid campaign_id FK
    text title
    uuid image_id
    uuid primary_parent_map_id
    timestamptz created_at
    timestamptz updated_at
  }
  pins {
    uuid owner_id PK, FK
    uuid id PK
    uuid map_id FK
    float x "0 to 100, percent"
    float y "0 to 100, percent"
    text target_kind "note, map, url"
    uuid target_id
    text target_url
    text label
  }
  images {
    uuid owner_id PK, FK
    uuid id PK
    uuid campaign_id FK
    text mime
    bytea bytes
  }
```

Rules the database enforces:

- Deleting an owner deletes their campaigns, and deleting a campaign deletes its notes, maps, pins, and images
  (`ON DELETE CASCADE`, through composite foreign keys such as `(owner_id, campaign_id)`). Nothing else is touched.
- Pin coordinates are percentages: `CHECK (x BETWEEN 0 AND 100)`, and the same for `y`.
- A note's template is one of the seven; a pin's target is either a record id or a URL, never both.
- Ids are unique within an owner, as they are in the app. A backup that reuses the ids of another of the owner's
  campaigns is refused (409), so it can't overwrite that campaign.

The schema is created by numbered migrations (`server/src/migrate.ts`), and the database records how many have run
(`schema_version`). Migration 1 replaced the tables of the earlier shared-token version, dropping their data (that
was approved). Later migrations must `ALTER` tables, never drop them.

References that may point at deleted records in the app (favorites, the active session, a map's parent, pin
targets, a map's image) have no foreign key, so they can dangle here too. The app shows them as broken links.

## Access control

There are no accounts, emails, or passwords: online backup has to work for someone who knows nothing about servers.
Instead, the first backup asks the server for a **backup key** (`POST /api/owners`), a random secret like
`7KQ2-M9XD-…` (160 bits in Crockford base32, which avoids look-alike letters). The browser keeps it in localStorage
and sends it as `Authorization: Bearer <key>`; the app then asks the user to save it, because it's the only way back
to those backups on another computer. The user can copy the key, or a link (`<app>/#/backup-key/<key>`) that opens
the app and asks whether to use it. The key is in the URL fragment, which browsers never send to the server the app
is loaded from, and the page leaves itself out of the browser history.

- The server stores only the key's **SHA-256 hash**. There is no salt and no slow hash on purpose: those protect
  passwords people choose, which can be guessed. A 160-bit random key can't be, and a deterministic hash lets the
  server find the owner with an index lookup.
- Every query is limited to the caller's owner. Another key's campaign is "not found" (404), so the server never
  reveals that it exists.
- Because anyone can make a key, the server enforces **quotas**: 100 MB per key (413) and 400 MB for the whole
  server (507, under Neon's free 0.5 GB). Quota checks run under a per-owner advisory lock, so one owner's uploads
  can't race past the limit. New keys are limited to 60 per hour for everyone together, counted in memory. Not per IP
  address: behind Render's proxy, the address a request claims can be faked, and the quotas limit the damage anyway.
  Quotas count the size of the uploaded zip, which is close to what is stored, since images are stored uncompressed.
- A zip can unpack to far more than its own size, so the server unzips an upload a slice at a time and stops (413)
  once it passes 100 MB. It counts the bytes that come out, not the sizes the zip claims, and skips files that a
  backup doesn't have without unpacking them.
- CORS only lets the app's own origin call the server from a browser.

## Testing

- **App** (Vitest, IndexedDB faked with fake-indexeddb): the repository functions, the invariants in `CLAUDE.md`,
  backups, and `cloudSync.ts` with a mocked `fetch`.
- **Server** (Vitest, real Postgres): every route, including backup keys (only their hash is stored; 401 for
  missing or unknown keys), isolation between keys, quotas, the key rate limit (with a fake clock), migrating from
  the old unversioned tables, CORS, refused uploads, and that a campaign uploaded and downloaded again comes back with
  exactly the same records and image bytes. The test fixture is the app's sample campaign as the app exports it, so
  the two halves are tested against the same file.
- **The seam between them**: an app test fails if a record gains a property the server doesn't store, so the two
  formats can't drift apart unnoticed. Another compares the app's copy of the key helpers with the server's.

## Continuous integration and deployment

```mermaid
flowchart LR
  push["git push / pull request"] --> ci["GitHub Actions"]
  ci --> client["client job<br/>typecheck, test, build"]
  ci --> server["server job<br/>typecheck, test against Postgres 16, build"]
  main["merge to main"] --> vercel["Vercel builds and deploys the app"]
  main --> render{"Render: CI passed?"}
  render -- yes --> deploy["Render deploys the server"]
```

Both hosts deploy from `main` through their GitHub integrations, so CI needs no deploy secrets. Render waits for the
CI checks to pass before deploying (`autoDeployTrigger: checksPass` in `render.yaml`).

## Limits

- Last backup wins; there is no merging of edits made in two browsers.
- A lost backup key can't be recovered, and anyone who has the key can see and change its backups. The app says
  both plainly.
- Each key may store 100 MB, and the server 400 MB in all. Keys that are never used again aren't cleaned up yet
  (`owners.last_used_at` is there for that).
- Render's free server sleeps when idle, so the first request after a while takes up to a minute (the app says so).
- Backups are limited to 50 MB, which is mostly map images.
