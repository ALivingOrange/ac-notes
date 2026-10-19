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
  repo -- "HTTPS + Bearer token<br/>backup zip" --> api["Hono API<br/>server/src/app.ts"]
  api --> db["Repository layer<br/>server/src/db.ts"]
  db --> pg[("Postgres<br/>campaigns, notes, maps,<br/>pins, images")]
```

| Part | Technology | Hosted on | Code |
|---|---|---|---|
| Frontend | Vite, React, TypeScript, PWA | Vercel (static files) | repo root, `src/` |
| Working copy of the data | IndexedDB (Dexie) | the user's browser | `src/db/` |
| Backend | Node, Hono, TypeScript | Render (web service) | `server/` |
| Database | PostgreSQL | Neon | `server/src/migrate.ts` |
| CI | GitHub Actions | GitHub | `.github/workflows/ci.yml` |

## Why the server is a backup, not the main store

At the table, the app has to answer instantly and keep working on a bad connection. So the browser's IndexedDB stays
the **working copy**: every edit autosaves there, and searching, links, and maps never wait for the network. The
server keeps **copies of whole campaigns** in Postgres, which the user pushes and pulls with a button:

- **Back up to cloud** uploads the campaign; the server replaces its copy.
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

  DM->>App: Back up to cloud
  App->>App: exportCampaign() → zip
  App->>API: PUT /api/campaigns/:id (zip, Bearer token)
  API->>API: backupFromZip(): unzip and check every record
  API->>PG: one transaction: delete the old copy, insert campaign, notes, maps, pins, images
  API-->>App: summary (notes, maps, size)

  DM->>App: Restore
  App->>API: GET /api/campaigns/:id
  API->>PG: read the campaign's rows (one snapshot)
  API->>API: backupToZip()
  API-->>App: zip
  App->>App: backupFromZip() → ask before replacing → importCampaign() (rebuilds the link index)
```

Reusing the format meant the backup code the app already had tests for became the client half of the API. The
server checks uploads as strictly as the app checks imported files, so bad data never reaches the database.

## Database schema

The tables mirror the app's data model (the "Data model" section of `CLAUDE.md`), with real columns rather than one
JSON blob, so the data can be queried and the database enforces the rules it can.

```mermaid
erDiagram
  campaigns ||--o{ notes : "has"
  campaigns ||--o{ maps : "has"
  campaigns ||--o{ images : "has"
  maps ||--o{ pins : "has"

  campaigns {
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
    uuid id PK
    uuid campaign_id FK
    text title
    text_array aliases
    text template "npc, location, faction, item, session, blank"
    jsonb fields "text or a link per field"
    text body "markdown"
    timestamptz created_at
    timestamptz updated_at
  }
  maps {
    uuid id PK
    uuid campaign_id FK
    text title
    uuid image_id
    uuid primary_parent_map_id
    timestamptz created_at
    timestamptz updated_at
  }
  pins {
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
    uuid id PK
    uuid campaign_id FK
    text mime
    bytea bytes
  }
```

Rules the database enforces:

- Deleting a campaign deletes its notes, maps, pins, and images (`ON DELETE CASCADE`). Nothing else is touched.
- Pin coordinates are percentages: `CHECK (x BETWEEN 0 AND 100)`, and the same for `y`.
- A note's template is one of the six; a pin's target is either a record id or a URL, never both.
- Ids are unique across the whole server, as they are in the app. A backup that reuses another campaign's ids is
  refused (409), so it can't overwrite that campaign.

References that may point at deleted records in the app (favorites, the active session, a map's parent, pin
targets, a map's image) have no foreign key, so they can dangle here too. The app shows them as broken links.

## Access control

There are no user accounts in scope. The server has one shared secret, `SYNC_TOKEN`. The user types it on the
Campaigns & backups page once; it is kept in that browser's localStorage and sent as `Authorization: Bearer …`.
Without it, anyone who found the server's URL could read or overwrite campaigns. CORS only lets the app's own origin
call the server from a browser.

## Testing

- **App** (Vitest, IndexedDB faked with fake-indexeddb): the repository functions, the invariants in `CLAUDE.md`,
  backups, and `cloudSync.ts` with a mocked `fetch`.
- **Server** (Vitest, real Postgres): every route, including access control, CORS, refused uploads, and that a
  campaign uploaded and downloaded again comes back with exactly the same records and image bytes. The test fixture is the app's sample
  campaign as the app exports it, so the two halves are tested against the same file.
- **The seam between them**: an app test fails if a record gains a property the server doesn't store, so the two
  formats can't drift apart unnoticed.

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
- One shared token, not per-user accounts.
- Render's free server sleeps when idle, so the first request after a while takes up to a minute (the app says so).
- Backups are limited to 50 MB, which is mostly map images.
