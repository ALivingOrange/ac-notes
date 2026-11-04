# AC Notes online backup server

Keeps copies of whole campaigns in Postgres (with the map images optionally in a Cloudflare R2 bucket), so a campaign can be restored in another browser or after a browser's
data is cleared. The app stays offline-first: it only talks to this server when the user presses a button in the
Online backup section of the Campaigns & backups page, such as **Back up online** or **Restore**.

How to run it locally, the environment variables, and how it's deployed are in [docs/development.md](../docs/development.md) and
[docs/deployment.md](../docs/deployment.md).

## Files

| File | What it does |
|---|---|
| `src/index.ts` | Starts the server: reads the settings, migrates the database, listens. |
| `src/config.ts` | Reads and checks the environment variables. |
| `src/app.ts` | The routes (Hono), backup key checks, CORS, the key rate limit, and the upload size limit. |
| `src/loginToken.ts` | Checks and hashes login tokens (what the app sends instead of its backup key). |
| `src/db.ts` | Every database query (the repository layer), including the storage quotas, and the order of image store steps. |
| `src/imageStore.ts` | Where images go when R2 is set up: the R2 store (S3 API, signed with `aws4fetch`), and an in-memory one for tests. |
| `src/migrate.ts` | The tables, as numbered migrations. Safe to run again; runs on every start. |
| `src/backupFormat.ts` | Reads, checks, and writes the backup zip, compatibly with the app's `src/db/backup.ts`, and checks that its text is encrypted. |
| `test/` | Vitest tests. `api.test.ts` runs against a real Postgres (`TEST_DATABASE_URL`). |

## Backup keys and login tokens

There are no accounts. A **backup key** is what owns backups: whoever has a key can see and change that key's
backups, and nobody else's. The app makes the key itself the first time the user backs up, and **never sends it**.

- A key is 160 random bits in Crockford base32 (`0-9` and `A-Z` without `I`, `L`, `O`, `U`): 32 characters,
  shown as 8 groups of 4, e.g. `7KQ2-M9XD-A1B2-C3D4-E5F6-G7H8-J9K0-MNPQ`. Making, normalizing, and formatting keys is
  all in the app (`src/lib/backupKey.ts`); this server never sees one.
- From the key, the app derives (HKDF-SHA256) a **login token**, 64 lowercase hex characters, and sends it as
  `Authorization: Bearer <token>`. The token can't be turned back into the key. The server stores only the token's
  SHA-256 hash (`owners.key_hash`; see `loginToken.ts` for why there's no salt or slow hash). A lost key can't be
  recovered.
- Every campaign, note, map, pin, and image row has an `owner_id`, and every query filters on it. Another key's
  campaign is simply "not found".
- Anyone can register a key, so the server limits how much they can store, counted unzipped: 100 MB per key, 400 MB for the whole
  server (under Neon's free 0.5 GB; 8000 MB with images in R2), and 60 new keys per hour for everyone together. See
  `.env.example` to change them.

## End-to-end encryption

The server stores only ciphertext for what users write, and nothing that can decrypt it. All of the cryptography
is in the app (`src/lib/encryption.ts`, `src/db/backupEncryption.ts`, Web Crypto); the server only checks shapes.

- The same backup key also gives the app a **wrap key**, which never leaves the browser. When the key is made, the
  app makes a random 256-bit **data key**, encrypts it with the wrap key, and registers it with the server as
  `wrappedDataKey` (`owners.wrapped_data_key`). The server hands it back from `GET /api/owners/me`; only the app can
  unwrap it.
- The data key encrypts, with AES-256-GCM: the campaign's name; each note's title, aliases, body, and field values
  (link fields too); map titles; pin labels and web links; and image bytes. Text is stored as `e1:` + base64; an
  image is stored as its encrypted bytes. Each value is encrypted for its place (say, the body of note `<id>`), so
  swapping ciphertexts between rows or columns makes the restore fail instead of mixing data up.
- Still readable here: ids, timestamps, templates, field names, pin positions and the notes or maps pins point to,
  favorite/recent/active-session ids, image types, sizes, and counts. The tables and the zip format are the same as
  before encryption; only those values became ciphertext.
- **A PUT with plain text is refused (400).** `checkEncrypted` (in `backupFormat.ts`) checks that every value the
  app encrypts is `e1:` + base64, so an old or broken copy of the app can never get plain text stored. Image bytes
  can't be checked this way.
- Planned: email accounts. An account would keep a second copy of the data key, wrapped with a key derived from
  the password, and the backup key would become the account's recovery code: resetting the password by email keeps
  the account, and the recovery code keeps the data. That adds a column and routes; nothing here has to be redone.

## API

Errors are JSON: `{ "error": "<message for the user>" }`. "Key" below means the route needs
`Authorization: Bearer <login token>`; without a known token it answers **401**.

| Method | Path | Key | Request | Response |
|---|---|---|---|---|
| GET | `/api/health` | | | `{ "ok": true }` |
| POST | `/api/owners` | | `{ loginToken, wrappedDataKey }` | 201 `{}`: registers a new key. 400 if either is malformed, 409 if the token is taken, 429 past the hourly limit |
| GET | `/api/owners/me` | ✓ | | `{ createdAt, usedBytes, quotaBytes, campaignCount, wrappedDataKey }` |
| DELETE | `/api/owners/me` | ✓ | | 204: deletes all of the key's backups, and the key |
| GET | `/api/campaigns` | ✓ | | `[{ id, name, exportedAt, updatedAt, sizeBytes, noteCount, mapCount }]` (`name` is encrypted) |
| GET | `/api/campaigns/:id` | ✓ | | The campaign's backup zip (`application/zip`), or 404 |
| PUT | `/api/campaigns/:id` | ✓ | An encrypted backup zip (at most 50 MB) | The campaign's summary, as in the list |
| DELETE | `/api/campaigns/:id` | ✓ | | 204, or 404 |

A PUT replaces everything the key stored for that campaign, in one transaction. It is refused with:

- **400** if the body isn't a valid backup, is a backup of a different campaign than `:id`, or isn't encrypted
- **409** if any note, map, pin, or image in it belongs to another of the key's campaigns (ids are unique per key,
  as they are in one browser, so a backup can't overwrite another campaign's records). Two keys may store the same
  ids, e.g. after both imported the same backup file.
- **400** if two images in it name the same file
- **413** if it is larger than 50 MB, unzips to more than 100 MB, has more than 1000 images or 40,000 notes, maps, and pins,
  has a `campaign.json` that unzips to more than 8 MB,
  or would take the key past its quota
- **429** if the key is busy with another change, or the server with another upload or restore (restores too)
- **507** if it would take the whole server past its storage cap

## Database migrations

`migrate()` runs on every start. The database records how many migrations it has had in `schema_version`, and the
server runs the newer entries of `MIGRATIONS` in order, each in its own transaction under an advisory lock (so two
servers starting at once take turns). Migration 1 is the baseline: every table as it stands.

### Rules for new migrations

The stored backups are people's only online copy, and the server can't rebuild them. Rules marked *(tested)* fail
`npm test` if broken.

1. **Add to the end; never edit.** A migration on `main` never changes, the baseline included, and the numbering never
   restarts. *(tested: `MIGRATION_HASHES`. A new migration adds its hash there; update a hash only while that migration
   hasn't reached `main`.)*
2. **Destroy nothing.** No dropping or renaming tables, columns, or types, no `TRUNCATE`, no `DELETE FROM`. Dropping a
   constraint or index to replace it is fine. *(tested: `DESTRUCTIVE_SQL`.)* A real exception needs the project owner's
   approval for that migration, and it says in a comment what is lost and why.
3. **The previous version must keep working on the new tables.** The old server may still be answering while the new
   one migrates, and browsers keep running a cached copy of the app for as long as they stay offline. So a new column
   is nullable or has a `DEFAULT` (an upload from an older app won't set it), and nothing older code reads or writes
   goes away. To retire a column, stop using it and leave it in place.
4. **Existing rows must pass.** A new `CHECK`, `NOT NULL`, or `UNIQUE` has to hold for what is already stored, and a
   new `CHECK` must still allow every value it allowed before. A migration that fails rolls back, but then the server
   won't start until a fixed one is deployed. *(tested for the first version's rows: "keep what was stored at the first
   version".)*
5. **Never read or rewrite what is encrypted.** The server can't read titles, aliases, bodies, field values, map titles,
   pin labels, web links, campaign names, or image bytes, and can't reformat them. Changing their format is the app's
   job at its next backup, and the app must go on reading the old format. Anything new that users write is encrypted
   too; anything new the server can read goes in "What the server can see" in the app.
6. **Postgres only, and quick.** A migration can't touch R2 (`sweepOrphans` removes objects no row names). It has no
   time limit but requests do, and it holds its locks until it commits, so nothing that rewrites a whole table of image
   bytes. Everything runs in one transaction, so no `CREATE INDEX CONCURRENTLY`.
7. **Forward only.** There are no down migrations, and a mistake is fixed by the next migration. The server refuses to
   start on a database that has had more migrations than it knows, so going back to code from before a deployed
   migration won't start: fix forward instead. (The refusal also protects the count: skipping migrations silently is
   worse than not starting.)
8. **Keep the rest in step.** A change to what is stored also changes `backupFormat.ts` and `db.ts`, here and in the
   app's `src/db/backup.ts`, along with `BACKUP_VERSION` if the backup's layout changed (see "The backup zip" below). A
   migration that moves or fills in data adds a test that starts from the version before it, with rows in place.

## Images in R2

With the `R2_*` settings, map images go to an R2 bucket and each `images` row holds the object's name (`object_key`)
instead of its bytes (a CHECK says exactly one of the two is set). Without them, nothing changes. R2
can't be part of a Postgres transaction, so the steps are ordered so that a failure leaves at worst unused objects,
never a backup with missing images:

- **PUT**: check the quota, upload the images as `<owner>/<campaign>/<upload id>/<image id>` (a fresh upload id each
  time, so nothing is overwritten), then run the usual transaction. After it commits, the replaced copy's objects are
  deleted; if anything failed, the new ones are deleted instead.
- **GET**: read the rows in one snapshot, then fetch the objects. If an upload replaced the campaign in between (an
  object is gone), read again.
- **DELETE** (campaign or key): under the owner's lock, note the objects, delete the rows, then the objects.
- A failed object delete is only logged. `sweepOrphans` runs on each start and deletes objects that no row names and
  that are over an hour old.

Rows from before keep their bytes, and are read as before, until their campaign is backed up again.

## The backup zip

The same file the app's **Export campaign** button makes, except that online backups have their text and images
encrypted:

```
campaign.json        { format: "ac-notes-campaign", version: 2, exportedAt, campaign, notes, maps, pins, images }
images/<id>.<ext>    one file per map image
```

The server unpacks it into tables and builds the zip again for downloads, with records sorted by id, so the same data
always gives the same file. The app's `src/db/backup.test.ts` runs this server's `backupFromZip` (and `checkEncrypted`, on an encrypted
export) on an app export and
fails if anything comes back changed (a record gained a property the server doesn't store) or the template lists
differ; when that happens, add it to `backupFormat.ts`, `db.ts`, and a new migration in `migrate.ts`, and bump
`BACKUP_VERSION` in both places.

`test/fixtures/sample-campaign.zip` is the app's sample campaign (`src/sample/seed.ts`) as the app exported it (plain
text). The tests upload it with its text made to look encrypted (`fakeEncryptBackup` in `test/helpers.ts`: the
server only checks the shape, so it needn't be real ciphertext), and check that downloading it again gives back
exactly the same `campaign.json` and image files.
