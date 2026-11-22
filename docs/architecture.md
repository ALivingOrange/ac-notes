# AC Notes architecture

AC Notes is an offline-first notes app for game masters. Its core values are fast retrieval at the table,
predictable automation, and no sorting busywork. This note explains how the frontend, backend, and database fit
together, and why.

## The pieces

```mermaid
flowchart LR
  subgraph browser["Browser"]
    ui["React UI<br/>src/components/"] --> repo["Repository layer<br/>src/db/"]
    repo --> idb[("IndexedDB via Dexie<br/>campaigns, notes, maps,<br/>pins, images, linkIndex,<br/>dataKeys")]
    sw["Service worker<br/>(caches the app)"]
  end
  repo -- "HTTPS + session token<br/>encrypted backup zip" --> api["Hono API<br/>server/src/app.ts"]
  api --> db["Repository layer<br/>server/src/db.ts"]
  db --> pg[("Postgres<br/>owners, sessions, email_tokens,<br/>campaigns, notes, maps, pins, images")]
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
| `lib/` | Plain logic with no React or database: wikilinks, automation rules, search, grouping, map math, the folder importer and Markdown exporter |
| `sample/` | The sample campaign (`seed.ts`) and its map images |
| `styles/` | CSS, one file per part of the screen, imported in order by `styles/index.css` |

## Command palette search

The palette (Ctrl+K, `components/layout/CommandPalette.tsx`) ranks with `searchPalette` in `lib/search.ts`. It
searches note titles and aliases and map titles (fuzzy, like the `[[` autocomplete), field values (word start or
substring), and note bodies. Each result appears once, in its best group, and the groups never mix: every
title/alias match ranks above every field match, which ranks above every body match. Within a group: score, then
title, then a note before a map with the same title, then id, so the order is deterministic.

Bodies are searched as the user sees them: `bodyToPlainText` replaces each stored `[[id:…]]`/`[[map:…]]` link with
its display text or the target's current title, so ids never match, and `toSearchText` drops markdown markers and
link URLs and joins whitespace. Body matching is by words, not scattered letters: every query word must appear (as
a substring); appearing together as a phrase and at word starts score higher. A body match shows a snippet
(`bodySnippet`) around the first match, rendered as text with `<mark>`s, never as HTML.

The palette prepares this text once when it opens or the notes change, not per keystroke. Searching 5,000 notes of
about 2,400 characters each takes 5 to 30 ms.

## Confirmations

Questions such as "Delete note?" use one in-app `<dialog>` (`components/common/ConfirmDialog.tsx`), never
`window.confirm`. `ConfirmProvider` wraps the campaign view; `useConfirm()` returns
`confirm({ title, message, confirmLabel, danger }): Promise<boolean>`, true only for the confirm button (Cancel, Escape
and a click beside it are false). A `danger` question draws the confirm button red and focuses Cancel, so Enter
doesn't delete; others focus the confirm button. Blank lines in `message` make paragraphs.

The dialog opens with `showModal()`, so it stacks above a dialog that is already open (New map asks "Throw away this
drawing?" from inside itself; its Escape is prevented and asks first). The provider renders it after everything else,
so the last `dialog[open]` in the page is the top one: the tutorial (`scanScreen`) looks only inside that one.
`confirmImport` takes the confirm function as an argument, since it isn't a component.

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

Since nothing backs up by itself, the sidebar reminds the user ("Last backed up 12 days ago"). The browser remembers,
per campaign, when it was last backed up online and when it was last exported to a file (`src/lib/cloudSettings.ts`,
in localStorage like other preferences, so a restore or import doesn't bring old times along). Each save notifies
`subscribeToBackupTimes`, which `useLastBackup` reads through `useSyncExternalStore`, so the line changes the moment a
backup or export finishes; `storage` events carry it to other tabs.

## One format for files and the network

The app could already export a campaign to a .zip file (`campaign.json` plus one file per image) and import it
again. The network uses **exactly that file**:

```mermaid
sequenceDiagram
  actor DM as Game master
  participant App as App (browser)
  participant API as Server
  participant PG as Postgres

  DM->>App: Back up online
  opt logged out: signing up or logging in
    App->>App: stretch the password; derive the login secret and wrap key
    App->>API: POST /api/sessions { login, loginSecret }
    API->>PG: check the secret's SHA-256, make a session
    API-->>App: session token, wrapped data key
    App->>App: unwrap the data key, and keep it in IndexedDB (it can't be read out)
  end
  App->>App: readCampaignBackup() → encryptBackup() → zip
  App->>API: PUT /api/campaigns/:id (zip, Bearer session token)
  API->>PG: find the owner by the token's hash; is the email confirmed, and are the backups unlocked?
  API->>API: backupFromZip() and checkEncrypted(): unzip, check every record, refuse plain text
  API->>PG: one transaction: check the quotas, delete the owner's old copy, insert campaign, notes, maps, pins, images
  API-->>App: summary (notes, maps, size)

  DM->>App: Restore
  App->>API: GET /api/campaigns/:id (Bearer session token)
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

Every record belongs to an **owner**, the account it was uploaded with, and record tables are keyed by
`(owner_id, id)`. Ids are unique within one owner, as they are within one browser, but two owners can hold the same
records (for example, after both imported the same backup file).

```mermaid
erDiagram
  owners ||--o{ campaigns : "owns"
  owners ||--o{ sessions : "logged in with"
  owners ||--o{ email_tokens : "emailed"
  campaigns ||--o{ notes : "has"
  campaigns ||--o{ maps : "has"
  campaigns ||--o{ images : "has"
  maps ||--o{ pins : "has"

  owners {
    uuid id PK
    text username UK "unique ignoring case"
    text email UK "unique ignoring case"
    timestamptz email_verified_at
    bytea login_hash "SHA-256 of the login secret"
    text kdf_salt
    int kdf_iterations
    text wrapped_data_key "for the password; null if locked or none"
    bytea recovery_hash "SHA-256 of the recovery proof"
    text recovery_wrapped_data_key "for the recovery code"
    timestamptz backups_delete_at "set while locked"
    int key_generation "the newest data key's number"
    bytea old_recovery_hash "the old key's code, while it waits"
    text old_recovery_wrapped_data_key "the old key, for its old code"
    timestamptz old_backups_delete_at "set while the old key waits"
    text old_wrapped_data_key "the old key, wrapped by the newest, once open"
    timestamptz storage_granted_at "null while waiting for a slot"
    timestamptz paid_until "paid while in the future"
    timestamptz created_at
    timestamptz last_used_at "login, session request, or upload"
    timestamptz no_backups_since "null while it has backups"
    timestamptz unused_notice_at "when the unused notice went"
  }
  sessions {
    bytea token_hash PK "SHA-256 of the token"
    uuid owner_id FK
    timestamptz created_at
    timestamptz last_used_at
  }
  email_tokens {
    bytea token_hash PK "SHA-256 of the token"
    uuid owner_id FK
    text purpose "verify or reset"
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
    int key_generation "the data key that encrypted it"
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
(`schema_version`). New migrations follow the rules in [server/README.md](../server/README.md#rules-for-new-migrations):
they only add to the end, destroy no data, and leave the previous version of the server and app working.

References that may point at deleted records in the app (favorites, the active session, a map's parent, pin
targets, a map's image) have no foreign key, so they can dangle here too. The app shows them as broken links.

## Access control

An account has a username, an email, and a password, which never reaches the server: the browser stretches it and sends
a **login secret** derived from it (next section). Logging in gives a random **session token**, sent as
`Authorization: Bearer <token>`. It opens nothing by itself, since backups are encrypted. The email has to be confirmed by
an emailed link before backing up.

- The server stores only **SHA-256 hashes** of login secrets, recovery proofs, session tokens, and emailed tokens. A slow hash
  wouldn't add anything: tokens are random, and each password guess has already cost the browser's slow hash, whichever
  way it is tested.
- Every query is limited to the caller's owner. Another account's campaign is "not found" (404), so the server never
  reveals that it exists.
- Because anyone can make an account, the server enforces **quotas**: 40 MB per account (413) and 400 MB for the whole
  server (507, under the 1 GB on Neon's free plan (check the Neon dashboard); 8000 MB with images in R2). Records always live in Postgres, which is far smaller
  than R2, so they have caps of their own: 10 MB of records per account (413, "too much text") and 400 MB kept in
  Postgres for the whole server (507). Quota checks run under a per-owner advisory lock, so one owner's uploads
  can't race past the limit.
- Only **`FREE_SLOTS`** accounts get online storage (by default as many as the server-wide cap holds at the full quota
  each: 10, or 200 with R2), so every account that has a slot can really fill its quota. A slot goes to a confirmed account
  as soon as one is free, the one confirmed longest ago first (`grantFreeSlots`, under a server-wide advisory lock): on
  start, when an email is confirmed, when an account is deleted, and when an account is loaded. There's no timer, since the
  free server sleeps, and no holding a slot for whoever is first in line, since an account that never comes back would hold
  up everyone behind it. A waiting account can log in, list, restore, and delete, but a PUT answers 403. An account keeps
  its slot until it is deleted, locked or not. `GET /api/status` tells the sign-up form how many slots are left.
  A paid account stores without a slot, and is never given one, so paying never takes a slot from someone in line.
  `owners.storage_granted_at` (when an account got its slot) is something the server can see.
- **Free accounts left unused are cleaned up** (`cleanup.ts`, on every start and after a request once a day has passed, a few per step,
  oldest first), so slots go
  to people who use them. Free means `owners.paid_until` is null or past; paid accounts (set by hand for now) are
  skipped. One with backups and no use for 6 months (a login, any request with a session, or an upload) is emailed;
  30 days after that email really went, its backups are deleted unless it was used meanwhile. One with no backups for
  30 days (since sign-up, or since its last backup went) is deleted, and its slot goes to the next account in line.
  Locked accounts (either key) are left to their lock's own wait. Each change is checked again under the owner's lock. New accounts are limited to 60 per hour for everyone together, counted in memory. Not per IP
  address: behind Render's proxy, the address a request claims can be faked, and the quotas limit the damage anyway.
  Quotas count what storing a backup takes (`storedBytes`: its images and its records), not the size of the zip, which
  can be a thousandth of that. The app works out the same number before uploading (`estimateStoredBytes` in
  `src/lib/backupSize.ts`), from the plain campaign plus what encrypting adds, without encrypting it: each text becomes
  `e1:` + base64 of a 12-byte IV, the ciphertext, and a 16-byte tag, and each image gains those 28 bytes. A test checks it
  against an encrypted export. `backupRoom` then compares it with the account's `usedBytes` and `quotaBytes`, less the
  campaign's own online copy (which the upload replaces; when the list of backups wasn't fetched, it assumes the best
  case), so the app refuses up front only what is sure not to fit, and the server stays the judge. The records alone
  (the same JSON without the images, as the server counts `record_bytes`) are compared the same way with
  `usedRecordBytes` and `recordsQuotaBytes` from the account. How much of the replaced copy was records isn't known, so
  the best case is assumed again: all of it, up to what the account's records use. A server that doesn't send those
  two fields gets only the overall check.
- Guessing is limited: 10 wrong passwords per username or email in 15 minutes. Emails are limited too: 5 per account per
  hour, and 90 per day overall, under the 100 a free Gmail account's script may send. The daily count is kept in the
  database (`emails_sent`, times only), since Render restarts the server often and Gmail's count doesn't start over.
- A zip can unpack to far more than its own size, so the server unzips an upload a slice at a time and stops (413)
  once it passes 100 MB. It counts the bytes that come out, not the sizes the zip claims, and skips files that a
  backup doesn't have without unpacking them.
- Each image in `campaign.json` must name its own file, because each entry is stored as its own copy: otherwise one
  file named a thousand times gets around that limit. A backup may also hold at most 1000 images and 40,000 notes,
  maps, and pins (413), since each image is a write to storage and each record a row, however small the zip is.
- `campaign.json` may unzip to at most 8 MB (413). Parsing JSON can take 22 times its size in memory, and running out
  of memory stops the whole server, which no error handler catches. Render's 512 MB gives Node a 259 MB heap.
- Requests can't pile up. An account runs one change at a time, because each waits for the owner's lock while holding a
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
  password["Password<br/>(only in the browser)"] -- "PBKDF2, then HKDF" --> secret["Login secret"]
  password -- "PBKDF2, then HKDF" --> wrap["Wrap key"]
  code["Recovery code<br/>(shown once, stored nowhere)"] -- "HKDF" --> proof["Recovery proof"]
  code -- "HKDF" --> rwrap["Recovery wrap key"]
  secret -- "sent; server stores SHA-256" --> server[("Server")]
  proof -- "sent to recover; server stores SHA-256" --> server
  data["Data key<br/>(random, 256 bits)"] -- "AES-GCM" --> wrapped["Wrapped once for each secret"]
  wrap -- "wraps" --> wrapped
  rwrap -- "wraps" --> wrapped
  wrapped -- "stored" --> server
  data -- "AES-GCM, per value" --> cipher["Encrypted backup"]
  cipher -- "PUT" --> server
```

- **Two values from each secret.** PBKDF2-SHA256 (600,000 rounds, with a salt per account) stretches the password, since
  people choose guessable ones; HKDF-SHA256 then gives the login secret (for the server) and a wrap key (never sent). The
  recovery code is already random, so it only needs HKDF. Neither sent value can be turned into a wrap key. The app refuses
  a server's request for fewer rounds, which would make the password easier to guess.
- **A separate data key** encrypts the backups. It's random, and kept on the server only in wrapped (encrypted) form, once
  for each secret. So changing the password wraps it again without re-encrypting any backup. In the browser it is a
  non-extractable `CryptoKey` in IndexedDB, so a reload needs no password, and a script can use it but not copy it out.
- **Forgetting the password.** An emailed link proves who someone is, but can't open backups. With the recovery code, the
  app wraps the data key for the new password and nothing else changes. Without it, the account keeps working but its
  backups are **locked** for 30 days and then deleted. While locked, nothing can replace or delete them, under the owner's
  lock so an upload already under way can't slip through. So someone who breaks into a user's email can lock the account,
  but can't read or destroy the backups, and the owner can still get them back with the code. Cancelling needs the code's
  proof, since the server can't tell a wrapped key from noise.
- **Paid accounts hold up to two keys.** A paid account can't be left a month without storage it pays for, so after a
  reset without the code the app makes a new data key and recovery code at once, and the locked key becomes the
  account's **old key**, still under its old code and its own date. Each campaign names the key that encrypted it (a
  number, which the server can see), uploads always use the newest, and the old key's campaigns stay locked as above.
  When the old code turns up, the app wraps the old key with the newest one (`data key:old:<n>`), so the password or the
  newest code then opens both, and each campaign keeps opening with its own key until it is backed up again under the
  newest. At the date, only the old key's campaigns go. Two keys is the limit: a second reset without a code while an
  old key is held locks the newest key the usual way.
- **Per-value encryption** (`src/db/backupEncryption.ts`): AES-256-GCM with a fresh random IV for each value. Each
  value is bound to its place (`note:<id>:body`, `map:<id>:title`, `image:<id>`, …) as "additional data", so the
  server can't move a note's text into another note, or swap two images: the restore fails and imports nothing.
- **Encrypted**: the campaign name; note titles, aliases, bodies, and field values (links too); map titles; pin
  labels and web links; image bytes. **Not encrypted**: the username and email, ids, timestamps, templates, field names, pin positions and
  what they point to, the favorites, recent notes, and active session, image types, sizes, and counts, which key (a
  number) encrypted each campaign, and whether the account is paid (not listed in the app while there are no
  paid accounts). The app lists the rest under "What the server can see". This kept the tables, the zip format, and the server's checks as they were.
- **The server refuses plain text.** It can't decrypt, but it checks that every encrypted value looks like the
  app's ciphertext (`e1:` + base64), so a stale or broken copy of the app can never get plain text stored.
- Exporting a campaign to a file stays plain text: that is the user's own copy, on their own computer.

## Untrusted files

Imported backups, note folders, and images (maps' and notes') may be hostile, and the login and every note are one script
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
- **Note bodies.** markdown-it runs with raw HTML off, and refuses `javascript:`-style link targets. Its image rule
  only accepts `![alt](image:<uuid>)`: `renderBody` writes an `<img>` with no `src`, and `useNoteImages` sets it to a
  `createImageUrl` URL for that image, only if it belongs to the note's campaign. Any other source (http, `data:`,
  `blob:`, a relative path) becomes a broken placeholder and is never fetched: an outside image would be a network
  call, and would tell its host when the note was opened.
- **Content Security Policy.** Builds carry `script-src 'self'; object-src 'none'; base-uri 'self'` as a meta tag.
  It stops script injected into the app's page, and `blob:` pages the app opens itself inherit it. A `blob:` URL the
  browser opens on its own (tested in Chromium by loading it in a new tab directly) does not inherit it, so it is a
  backstop and `createImageUrl` is still required. The dev server leaves it out, since hot reload needs an inline script.

## The map viewer

`MapViewer.tsx` draws one map; `useMapGestures` owns its view (pan and zoom), and the math is in `lib/mapView.ts`, which
is pure and tested. Every way of moving the map ends in a function there:

- **Wheel**: `wheelAction` turns a wheel event into a zoom or a pan, by the Maps setting `scrollMode`. In `zoom` mode
  every event zooms. In `pan` mode plain scrolling pans along both axes and Ctrl+wheel zooms: browsers send a trackpad
  pinch as Ctrl+wheel, with small deltas, so those count `PINCH_DELTA_FACTOR` times over. The app never guesses which
  device sent an event. Only wheel zooming builds up the overscroll that zooms out to the parent map or into a pin.
- **Buttons and keys**: `zoomStep` (about the viewport's center), `panStep`, and `fitView`. They stop at the zoom limits
  and never navigate. The buttons sit outside the viewport element, so pressing one can't start a pan or drop a pin.
  The keys (+ or =, −, 0, arrows) are fixed; they are ignored while typing, in dialogs and the pin popover, with Ctrl or
  Alt held, and when they match one of the configurable shortcuts. Arrow keys only act while focus is on the map or the
  page body, so they still scroll the sidebar when it has focus.

Moving and deleting pins can be undone. `MapViewer` keeps a stack of the last few changes in state (`lib/pinUndo.ts`
holds the pure push and pop), so it is forgotten when the map page unmounts. `deletePin` returns the pin as it was
stored, and undo hands it to `restorePin`, which puts back the same record in one transaction with its map's
LinkIndex rows, so links and backlinks return as they were. A test checks that the restored index matches
`rebuildLinkIndex()`. Undoing a move is an ordinary `updatePin` back to the old percentages.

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
calls outside online backup. It holds the page's type, never the URL hash, since an emailed link's token is in it.
`redactSecrets` scrubs recovery codes, tokens, and ids from all of it, including the description. A `mailto:` link is cut
to 1800 characters by whole characters; the order of the report keeps the description and newest error.

## Testing

- **App** (Vitest, IndexedDB faked with fake-indexeddb): the repository functions, the invariants in `CLAUDE.md`,
  backups, and `cloudSync.ts` against a small stand-in server, which runs the real key handling from end to end (a paid
  account's two keys too: each campaign opens with its own, uploads use the newest, and the old code keeps both). Every
  request is captured and searched: no password, recovery code, wrap key, or plain text ever leaves the browser.
- **App, encryption**: round trips, a wrong key or a moved ciphertext fails, the same text encrypts differently each
  time, and fixed test vectors for the login secret and recovery proof (if they changed, nobody could log in or open backups).
- **Server** (Vitest, real Postgres): every route, including accounts and sessions (only hashes are stored; 401 for
  missing or unknown tokens), reset links, the lock on backups (with an upload caught in the middle) and the deletion at
  its date, a paid account's second key (old campaigns locked, cancelling with the old code, only those purged at the
  date, no third key, no slot needed, the paid time ending), refusing plain-text uploads, isolation between accounts, quotas and the records caps, free slots (including two
  confirmations racing for the last one), the cleanup of unused free accounts (both rules at their boundaries, the email
  cap and relay failures deferring the notice, use cancelling it, paid and locked accounts skipped), the email cap across a restart, the rate limits (with a fake clock), migrations (they are never edited, destroy no data, and keep
  rows stored at the first version), CORS, refused uploads, and that a campaign uploaded and downloaded again comes back with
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

## Note images

A note shows a picture with `![alt](image:<uuid>)`. The bytes go in the same `images` table as map images; each image
row has the `campaignId` it belongs to and `addedAt`, when it was stored (Dexie version 4 added both, taking each map
image's campaign from its map and the upgrade time; it deleted images no map used, which could never be shown).
`BodyEditor` takes pasted or dropped picture files, and **Add image** opens a file picker. Each file is shrunk if big
(`shrinkIfBig`, below), stored (`addNoteImage` in `src/db/images.ts`), and only then is its markdown inserted at the
caret, so a preview never shows it broken.

- **Who uses an image.** A map, by `imageBlobId`, or a note body that contains `image:<uuid>` anywhere (even in code;
  over-counting only keeps an image longer). Only the image's own campaign counts.
- **When it goes.** `deleteUnusedImages` runs once at startup and deletes images nothing uses that were stored over
  24 hours ago (`UNUSED_IMAGE_GRACE_MS`). Not on every save: the user may cut an image's markdown to paste it into
  another note, or undo a deletion, and the picture must still be there. The grace period also covers a note that
  isn't saved yet in another tab, which a fresh tab's cleanup can't see. Deleting a map
  deletes its image only if no note body names it; deleting a campaign deletes all of its images.
- **Backups.** Export holds every image the campaign's maps and note bodies use. Online backups need no change:
  each image is already encrypted on its own (`image:<id>`), the server accepts images no map uses, and since note
  bodies are encrypted, it can't tell which note shows which image.
- **Folder import.** An image embedded in a note (`![[portrait.png]]`) that isn't imported as a map becomes a note image.

## Shrinking big images

`NewMapDialog` checks each chosen image with `shrinkImage` (`src/lib/imageShrink.ts`). An image added to a note goes
through the same check, and `shrinkIfBig` keeps the smaller copy whenever one would be offered, without asking. The rules are fixed numbers at
the top of that file and unit-tested; the canvas part was checked by hand in Chromium, Firefox, and WebKit.

- **Big** means a longest side over `SHRINK_MAX_SIDE_PX` (4096) or a file over `SHRINK_MIN_BYTES` (2 MB). SVG (drawn
  maps among them), GIF, and APNG are never shrunk: SVG is already small and sharp, and the others would lose their
  animation.
- **Size.** The longest side becomes 4096 and the other is rounded to a whole pixel, so a pin (a percentage) moves by
  under half a pixel. An image that is big only in bytes keeps its size and is re-encoded.
- **Format.** Decoded with `createImageBitmap`, drawn on an `OffscreenCanvas` (or a `<canvas>`) with high-quality
  smoothing, and encoded as WebP at quality 0.85. A browser that can't encode WebP returns a PNG instead, so the
  result's type is checked and the image is encoded again as PNG if any pixel is transparent, else JPEG. All three
  are picture types for `createImageUrl` and the backup format.
- **Offer.** Shown only if the copy is at most 90% of the original's bytes; otherwise the dialog says the image is
  kept. "Create map" waits for the check. An image that can't be decoded or encoded just gets no offer.
- Only a new map's image and a newly added note image are changed; stored images never are.

## Limits

- Last backup wins; there is no merging of edits made in two browsers.
- If the database leaks, each password can be attacked offline, at the cost of the slow hash per guess. That can't be
  avoided with passwords. Whoever controls the deployed JavaScript could also capture one.
- Someone who forgets their password and loses their recovery code loses their online backups, and a free account can't
  back up online for up to 30 days. Encryption makes this absolute: not even the server's operator can help. A paid
  account backs up again right away with a new key, but a campaign already backed up with the old key can't be replaced
  until its date (or the old code), and still counts towards the quota.
- Someone who breaks into a user's email can lock their account for 30 days, which is the price of the lock protecting
  the backups. They can't read or destroy the backups.
- Backups are deleted when the server starts or the owner returns, not on a timer, so they can outlast their date. They
  can't be opened after it.
- Each account may store 40 MB, and only `FREE_SLOTS` accounts get storage at all; the rest wait. A free account that is
  never used again keeps its slot for up to about 7 months (6 unused, 30 days after the email, 30 more with no backups),
  and longer while the server's daily emails run out. The cleanup has no timer: it runs on start and at most daily after
  a request, so on a server nobody calls it runs late.
- Render's free server sleeps when idle, so the first request after a while takes up to a minute (the app says so).
- Backups are limited to 50 MB, which is mostly images.
