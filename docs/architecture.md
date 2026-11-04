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
  repo -- "HTTPS + login token<br/>encrypted backup zip" --> api["Hono API<br/>server/src/app.ts"]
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
  opt the first time: no backup key yet
    App->>App: make a backup key and a data key; derive the login token and wrap key
    App->>API: POST /api/owners { loginToken, wrappedDataKey }
    API->>PG: insert owner (SHA-256 of the token, the wrapped data key)
    API-->>App: 201 (the key is kept in localStorage; the user is asked to save it)
  end
  App->>App: readCampaignBackup() → encryptBackup() → zip
  App->>API: PUT /api/campaigns/:id (zip, Bearer login token)
  API->>PG: find the owner by the token's hash
  API->>API: backupFromZip() and checkEncrypted(): unzip, check every record, refuse plain text
  API->>PG: one transaction: check the quotas, delete the owner's old copy, insert campaign, notes, maps, pins, images
  API-->>App: summary (notes, maps, size)

  DM->>App: Restore
  App->>API: GET /api/campaigns/:id (Bearer login token)
  API->>PG: read the owner's rows for the campaign (one snapshot)
  API->>API: backupToZip()
  API-->>App: zip
  App->>App: backupFromZip() → decryptBackup() → ask before replacing → importCampaign() (rebuilds the link index)
```

Reusing the format meant the backup code the app already had tests for became the client half of the API. The
server checks uploads as strictly as the app checks imported files, so bad data never reaches the database.
Encryption (below) kept the format: the same records, with what the user wrote replaced by ciphertext.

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
    bytea key_hash UK "SHA-256 of the login token"
    text wrapped_data_key "data key, encrypted by the app"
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
was approved). Migration 5 deleted the owners and backups stored before end-to-end encryption, since plain text
can't be encrypted afterwards (also approved). Later migrations must `ALTER` tables, never drop them.

References that may point at deleted records in the app (favorites, the active session, a map's parent, pin
targets, a map's image) have no foreign key, so they can dangle here too. The app shows them as broken links.

## Access control

There are no accounts, emails, or passwords: online backup has to work for someone who knows nothing about servers.
Instead, the first backup makes a **backup key** in the browser, a random secret like `7KQ2-M9XD-…` (160 bits in
Crockford base32, which avoids look-alike letters). The browser keeps it in localStorage and never sends it: it
sends a **login token** derived from it (next section) as `Authorization: Bearer <token>`. The app asks the user to
save the key, because it's the only way back to those backups on another computer. The user can copy the key, or a link (`<app>/#/backup-key/<key>`) that opens
the app and asks whether to use it. The key is in the URL fragment, which browsers never send to the server the app
is loaded from, and the page leaves itself out of the browser history.

- The server stores only the token's **SHA-256 hash**. There is no salt and no slow hash on purpose: those protect
  passwords people choose, which can be guessed. A token from a 160-bit random key can't be, and a deterministic
  hash lets the server find the owner with an index lookup.
- Every query is limited to the caller's owner. Another key's campaign is "not found" (404), so the server never
  reveals that it exists.
- Because anyone can make a key, the server enforces **quotas**: 100 MB per key (413) and 400 MB for the whole
  server (507, under Neon's free 0.5 GB). Quota checks run under a per-owner advisory lock, so one owner's uploads
  can't race past the limit. New keys are limited to 60 per hour for everyone together, counted in memory. Not per IP
  address: behind Render's proxy, the address a request claims can be faked, and the quotas limit the damage anyway.
  Quotas count what storing a backup takes (`storedBytes`: its images and its records), not the size of the zip, which
  can be a thousandth of that.
- A zip can unpack to far more than its own size, so the server unzips an upload a slice at a time and stops (413)
  once it passes 100 MB. It counts the bytes that come out, not the sizes the zip claims, and skips files that a
  backup doesn't have without unpacking them.
- Each image in `campaign.json` must name its own file, because each entry is stored as its own copy: otherwise one
  file named a thousand times gets around that limit. A backup may also hold at most 1000 images and 40,000 notes,
  maps, and pins (413), since each image is a write to storage and each record a row, however small the zip is.
- `campaign.json` may unzip to at most 8 MB (413). Parsing JSON can take 22 times its size in memory, and running out
  of memory stops the whole server, which no error handler catches. Render's 512 MB gives Node a 259 MB heap.
- Requests can't pile up. A key runs one change at a time, because each waits for the owner's lock while holding a
  database connection. The whole server runs one upload or restore at a time, because the largest upload peaks at about
  485 MB of Render's 512 MB. Both answer 429, before the body is read, so a refused upload costs no memory. A client
  that stalls mid-upload holds the turn until Node's five-minute request timeout, which blocks other uploads and
  restores but nothing else.
- Images in Postgres are read a megabyte at a time (`readImageBytes`). Postgres sends bytes as text at twice their
  size and the driver holds a whole answer in memory, so reading a 49 MB image in one query stops a 512 MB server.
- A request waits at most 20 seconds for a database connection. Its transactions have time limits (30 seconds for a
  lock, a minute for a statement), set with `SET LOCAL`, since Neon's pooled connections refuse them as connection
  settings. Migrations don't have them.
- CORS only lets the app's own origin call the server from a browser.

## End-to-end encryption

Whoever runs the server (or gets `DATABASE_URL` or the R2 credentials) can't read anyone's campaigns: the server
stores only ciphertext for what users write, and never sees anything that decrypts it. It uses the browser's Web
Crypto, with no extra libraries.

```mermaid
flowchart LR
  key["Backup key<br/>(only in the browser)"] -- "HKDF 'login'" --> token["Login token"]
  key -- "HKDF 'key wrap'" --> wrap["Wrap key"]
  token -- "sent; server stores SHA-256" --> server[("Server")]
  wrap -- "AES-GCM" --> wrapped["Wrapped data key"]
  wrapped -- "stored" --> server
  data["Data key<br/>(random, 256 bits)"] -- "wrapped by" --> wrapped
  data -- "AES-GCM, per value" --> cipher["Encrypted backup"]
  cipher -- "PUT" --> server
```

- **Two values from one key.** HKDF-SHA256 turns the backup key into a login token (for the server) and a wrap key
  (never sent). The token can't be turned back into the key or the wrap key.
- **A separate data key** encrypts the backups. It's random, made with the backup key, and kept on the server only
  in wrapped (encrypted) form. Keeping it separate means another secret can unlock it later without re-encrypting
  any backup (see Limits).
- **Per-value encryption** (`src/db/backupEncryption.ts`): AES-256-GCM with a fresh random IV for each value. Each
  value is bound to its place (`note:<id>:body`, `map:<id>:title`, `image:<id>`, …) as "additional data", so the
  server can't move a note's text into another note, or swap two images: the restore fails and imports nothing.
- **Encrypted**: the campaign name; note titles, aliases, bodies, and field values (links too); map titles; pin
  labels and web links; image bytes. **Not encrypted**: ids, timestamps, templates, field names, pin positions and
  what they point to, the favorites, recent notes, and active session, image types, sizes, and counts. The app lists
  these under "What the server can see". This kept the tables, the zip format, and the server's checks as they were.
- **The server refuses plain text.** It can't decrypt, but it checks that every encrypted value looks like the
  app's ciphertext (`e1:` + base64), so a stale or broken copy of the app can never get plain text stored.
- Exporting a campaign to a file stays plain text: that is the user's own copy, on their own computer.

## Untrusted files

Imported backups, Obsidian vaults, and map images may be hostile, and the backup key and every note are one script
away in the app's origin. The rules hold where the content is used rather than when it is imported, so they cover
whatever is already stored, and no import path can skip them.

- **Images.** An `<img>` never runs scripts, but the user can open one in its own tab, and there the browser treats
  the file as a page. A `blob:` URL has the app's origin. `createImageUrl` is the only source of image URLs: SVGs
  become `data:` URLs, whose origin is their own; exact picture types stay `blob:` URLs; anything else (a backup's
  manifest can claim `text/html` for a file that is both a GIF and a page) is relabeled `application/octet-stream`,
  which an `<img>` still shows if the bytes are a picture and a tab downloads. Only exact matches count, because
  browsers read `image/png;,text/html` as HTML. Files are stored unchanged.
- **Web-link pins.** `isWebUrl` allows http and https. Any other pin is shown as broken and can't be followed. The
  check can't be made on import, since a restored backup's URLs are still encrypted when it is read.
- **Note bodies.** markdown-it runs with raw HTML off, and refuses `javascript:`-style link targets.
- **Content Security Policy.** Builds carry `script-src 'self'; object-src 'none'; base-uri 'self'` as a meta tag.
  It stops script injected into the app's page, and `blob:` pages the app opens itself inherit it. A `blob:` URL the
  browser opens on its own (tested in Chromium by loading it in a new tab directly) does not inherit it, so it is a
  backstop and `createImageUrl` is still required. The dev server leaves it out, since hot reload needs an inline script.

## Crashes and bug reports

There are two error boundaries. One wraps the main pane and is keyed by the URL hash, so a page that fails to render
leaves the sidebar working and going elsewhere clears it. The other wraps the whole app. Both show `CrashScreen`, which
takes nothing from the app. It offers **Go to home page** as well as Reload, because the hash would reopen the same
broken page. **Save a copy** reads the database directly; a campaign holding a damaged record still saves, but
importing that copy is refused by the backup checks, so the copy is then for recovering text by hand.

`errorLog.ts` keeps recent errors in memory for reports. Boundaries can't see errors from event handlers or promises,
and those usually leave the app working, so they are logged without changing the screen. An error while the scripts
first load, before React starts, still leaves a blank page: the Content Security Policy rules out an inline fallback.

A report is text the user reads and then sends themselves, by `mailto:` or by copying, so the app stays free of network
calls outside online backup. It holds the page's type, never the URL hash, since `#/backup-key/<key>` holds a key.
`redactSecrets` scrubs keys, login tokens, and ids from all of it, including the description. A `mailto:` link is cut
to 1800 characters by whole characters; the order of the report keeps the description and newest error.

## Testing

- **App** (Vitest, IndexedDB faked with fake-indexeddb): the repository functions, the invariants in `CLAUDE.md`,
  backups, and `cloudSync.ts` with a mocked `fetch`.
- **App, encryption**: round trips, a wrong key or a moved ciphertext fails, the same text encrypts differently each
  time, and a fixed test vector for the login token (if it changed, every key would stop working).
- **Server** (Vitest, real Postgres): every route, including login tokens (only their hash is stored; 401 for
  missing or unknown tokens), refusing plain-text uploads, isolation between keys, quotas, the key rate limit (with a fake clock), migrating from
  the old unversioned tables, CORS, refused uploads, and that a campaign uploaded and downloaded again comes back with
  exactly the same records and image bytes. The test fixture is the app's sample campaign as the app exports it, so
  the two halves are tested against the same file.
- **The seam between them**: an app test fails if a record gains a property the server doesn't store, so the two
  formats can't drift apart unnoticed. Another runs the server's ciphertext check on a really encrypted app
  export.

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
  both plainly. Encryption makes the first one absolute: not even the server's operator can help.
- Planned: email accounts. An account would keep a second copy of the data key, wrapped with a key from the
  password, and the backup key would become the recovery code: a password reset by email keeps the account, and the
  recovery code keeps the data. Nothing in the encryption has to be redone for that.
- Each key may store 100 MB, and the server 400 MB in all. Keys that are never used again aren't cleaned up yet
  (`owners.last_used_at` is there for that).
- Render's free server sleeps when idle, so the first request after a while takes up to a minute (the app says so).
- Backups are limited to 50 MB, which is mostly map images.
