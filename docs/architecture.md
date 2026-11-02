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
  repo -- "HTTPS + session token<br/>backup zip" --> api["Hono API<br/>server/src/app.ts"]
  api --> db["Repository layer<br/>server/src/db.ts"]
  api -- "confirmation and<br/>reset emails (HTTPS)" --> relay["Email relay<br/>Apps Script → Gmail"]
  db --> pg[("Postgres<br/>owners, sessions, email_tokens,<br/>campaigns, notes, maps, pins, images")]
```

| Part | Technology | Hosted on | Code |
|---|---|---|---|
| Frontend | Vite, React, TypeScript, PWA | Vercel (static files) | repo root, `src/` |
| Working copy of the data | IndexedDB (Dexie) | the user's browser | `src/db/` |
| Backend | Node, Hono, TypeScript | Render (web service) | `server/` |
| Database | PostgreSQL | Neon | `server/src/migrate.ts` |
| Email | Google Apps Script web app, sending from Gmail | Google | `server/email-relay/Code.gs`, `server/src/mailer.ts` |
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

  DM->>App: Log in (once per browser)
  App->>API: POST /api/sessions { login, password }
  API->>PG: find the account, check the scrypt hash, insert a session (SHA-256 of the token)
  API-->>App: { token, account } (kept in localStorage)

  DM->>App: Back up online
  App->>App: exportCampaign() → zip
  App->>API: PUT /api/campaigns/:id (zip, Bearer token)
  API->>PG: find the session by the token's hash (and check the email is confirmed)
  API->>API: backupFromZip(): unzip and check every record
  API->>PG: one transaction: check the quotas, delete the owner's old copy, insert campaign, notes, maps, pins, images
  API-->>App: summary (notes, maps, size)

  DM->>App: Restore
  App->>API: GET /api/campaigns/:id (Bearer token)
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

Every record belongs to an **owner**, the account it was uploaded with, and record tables are keyed by
`(owner_id, id)`. Ids are unique within one owner, as they are within one browser, but two owners can hold the same
records (for example, after both imported the same backup file).

```mermaid
erDiagram
  owners ||--o{ campaigns : "owns"
  owners ||--o{ sessions : "logged in as"
  owners ||--o{ email_tokens : "emailed"
  campaigns ||--o{ notes : "has"
  campaigns ||--o{ maps : "has"
  campaigns ||--o{ images : "has"
  maps ||--o{ pins : "has"

  owners {
    uuid id PK
    text username UK "unique ignoring case"
    text email UK "unique ignoring case"
    text password_hash "scrypt, with its salt and cost"
    timestamptz email_verified_at "null until confirmed"
    timestamptz created_at
    timestamptz last_used_at
  }
  sessions {
    bytea token_hash PK "SHA-256 of the session token"
    uuid owner_id FK
    timestamptz created_at
    timestamptz last_used_at "expires 90 days after"
  }
  email_tokens {
    bytea token_hash PK "SHA-256 of the token in the link"
    uuid owner_id FK
    text purpose "verify, reset"
    timestamptz expires_at
    timestamptz created_at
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

- Deleting an owner deletes their campaigns, sessions, and email tokens, and deleting a campaign deletes its notes, maps, pins, and images
  (`ON DELETE CASCADE`, through composite foreign keys such as `(owner_id, campaign_id)`). Nothing else is touched.
- Pin coordinates are percentages: `CHECK (x BETWEEN 0 AND 100)`, and the same for `y`.
- A note's template is one of the seven; a pin's target is either a record id or a URL, never both.
- Ids are unique within an owner, as they are in the app. A backup that reuses the ids of another of the owner's
  campaigns is refused (409), so it can't overwrite that campaign.

The schema is created by numbered migrations (`server/src/migrate.ts`), and the database records how many have run
(`schema_version`). Once deployed, a migration is never edited, and later migrations `ALTER` tables rather than drop
them.

References that may point at deleted records in the app (favorites, the active session, a map's parent, pin
targets, a map's image) have no foreign key, so they can dangle here too. The app shows them as broken links.

## Access control

Online backup belongs to **accounts**: a username, an email, and a password. Signing up or logging in gives the browser a **session token**, which it keeps in
localStorage and sends as `Authorization: Bearer <token>`. Cookies would be the usual choice, but the app (Vercel)
and the server (Render) are on different sites, and browsers increasingly block cookies across sites; a header
works everywhere and needs no CSRF protection.

- **Passwords** are stored only as **scrypt** hashes (`server/src/passwords.ts`, from `node:crypto`), each with its
  own random salt. scrypt is slow and needs 32 MB per check on purpose, so a stolen database can be guessed at only
  a few passwords per second per account. The stored text records the cost settings, so they can be raised later
  without breaking older hashes. Rules are length only (8 to 200 characters, not the username), following NIST's
  advice that composition rules make passwords worse.
- **Tokens** (sessions and the links in emails, `server/src/tokens.ts`) are 256 random bits. The server stores
  only their **SHA-256**. No salt or slow hash: those protect guessable secrets, and a deterministic hash lets the
  server find the row with an index lookup. A session expires after 90 days unused; logging out deletes it;
  changing or resetting the password logs out every other browser.
- **Email** must be confirmed (a link that works once, for 24 hours) before an account can upload, so storage
  can't be filled by accounts with made-up addresses. **Password reset** emails a link that works once, for an
  hour. Asking for one answers the same whether or not the email has an account, so it doesn't reveal who uses the
  app. Render's free plan blocks SMTP, so the server can't talk to a mail server; it POSTs each email over HTTPS to
  a small Apps Script web app in the project's Gmail account, which sends it with `MailApp`. A shared secret keeps
  others from sending through it. This needs no email provider account, domain, or postal address, but a free Gmail
  account's scripts may send only 100 emails a day.
- Logging in gives the same answer, and takes the same time (a dummy hash is checked), for a wrong password and an
  unknown user. Sign-up does say when a username or email is taken: that can't be hidden from someone signing up.
- Every query is limited to the caller's owner. Another account's campaign is "not found" (404), so the server
  never reveals that it exists.
- **Rate limits**, counted in memory (not per IP address: behind Render's proxy, the address a request claims can
  be faked): 10 wrong passwords per username or email in 15 minutes, 60 sign-ups an hour and 90 emails a day for
  everyone together, and 5 emails an hour per account (counted in the database).
- Because anyone can sign up, the server enforces **quotas**: 20 MB per account (413) and 400 MB for the whole
  server (507, under Neon's free 0.5 GB). Quota checks run under a per-owner advisory lock, so one owner's uploads
  can't race past the limit. Quotas count the size of the uploaded zip, which is close to what is stored, since
  images are stored uncompressed.
- A zip can unpack to far more than its own size, so the server unzips an upload a slice at a time and stops (413)
  once it passes 100 MB. It counts the bytes that come out, not the sizes the zip claims, and skips files that a
  backup doesn't have without unpacking them.
- CORS only lets the app's own origin call the server from a browser.

## Testing

- **App** (Vitest, IndexedDB faked with fake-indexeddb): the repository functions, the invariants in `CLAUDE.md`,
  backups, and `cloudSync.ts` with a mocked `fetch`.
- **Server** (Vitest, real Postgres): every route, including accounts (only hashes of passwords and tokens are
  stored; 401 for missing or unknown sessions), the emailed links (through a fake mailer: used once, expired),
  isolation between accounts, quotas, the rate limits (with a fake clock), the migrations (each from a real older
  schema), CORS, refused uploads, and that a campaign uploaded and downloaded again comes back with
  exactly the same records and image bytes. The test fixture is the app's sample campaign as the app exports it, so
  the two halves are tested against the same file.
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
- Each account may store 20 MB, and the server 400 MB in all. There are no paid plans yet; a `plan` column with a
  quota per plan is the natural next step. Accounts that are never used again aren't cleaned up yet
  (`owners.last_used_at` is there for that).
- The email address can't be changed yet, and the Gmail relay sends at most 100 emails a day (the server stops at
  90). Past that, sign-ups still work and "Send the email again" can be used the next day. Mail from a plain Gmail
  address may land in spam; the app says to check there.
- Render's free server sleeps when idle, so the first request after a while takes up to a minute (the app says so).
- Backups are limited to 50 MB, which is mostly map images.
