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
| `src/backupKey.ts` | Makes, normalizes, formats, and hashes backup keys. |
| `src/db.ts` | Every database query (the repository layer), including the storage quotas, and the order of image store steps. |
| `src/imageStore.ts` | Where images go when R2 is set up: the R2 store (S3 API, signed with `aws4fetch`), and an in-memory one for tests. |
| `src/migrate.ts` | The tables, as numbered migrations. Safe to run again; runs on every start. |
| `src/backupFormat.ts` | Reads, checks, and writes the backup zip, compatibly with the app's `src/db/backup.ts`. |
| `test/` | Vitest tests. `api.test.ts` runs against a real Postgres (`TEST_DATABASE_URL`). |

## Backup keys

There are no accounts. A **backup key** is what owns backups: whoever sends a key can see and change that key's
backups, and nobody else's. The app asks for a key (`POST /api/owners`) the first time the user backs up, keeps it,
and sends it as `Authorization: Bearer <key>`.

- A key is 160 random bits in Crockford base32 (`0-9` and `A-Z` without `I`, `L`, `O`, `U`): 32 characters,
  shown as 8 groups of 4, e.g. `7KQ2-M9XD-A1B2-C3D4-E5F6-G7H8-J9K0-MNPQ`. Keys are accepted typed loosely:
  lowercase, with spaces or without hyphens, with `O` for zero and `I` or `L` for one.
- The server stores only the key's SHA-256 hash (`owners.key_hash`), and returns the key only once, when it makes
  it. A lost key can't be recovered.
- Every campaign, note, map, pin, and image row has an `owner_id`, and every query filters on it. Another key's
  campaign is simply "not found".
- Anyone can make a key, so the server limits how much they can store: 100 MB per key, 400 MB for the whole server
  (under Neon's free 0.5 GB; 8000 MB with images in R2), and 60 new keys per hour for everyone together. See
  `.env.example` to change them.

## API

Errors are JSON: `{ "error": "<message for the user>" }`. "Key" below means the route needs
`Authorization: Bearer <backup key>`; without a known key it answers **401**.

| Method | Path | Key | Request | Response |
|---|---|---|---|---|
| GET | `/api/health` | | | `{ "ok": true }` |
| POST | `/api/owners` | | | 201 `{ key }`, a new backup key. 429 past the hourly limit |
| GET | `/api/owners/me` | ✓ | | `{ createdAt, usedBytes, quotaBytes, campaignCount }` |
| DELETE | `/api/owners/me` | ✓ | | 204: deletes all of the key's backups, and the key |
| GET | `/api/campaigns` | ✓ | | `[{ id, name, exportedAt, updatedAt, sizeBytes, noteCount, mapCount }]`, by name |
| GET | `/api/campaigns/:id` | ✓ | | The campaign's backup zip (`application/zip`), or 404 |
| PUT | `/api/campaigns/:id` | ✓ | A backup zip (at most 50 MB) | The campaign's summary, as in the list |
| DELETE | `/api/campaigns/:id` | ✓ | | 204, or 404 |

A PUT replaces everything the key stored for that campaign, in one transaction. It is refused with:

- **400** if the body isn't a valid backup, or is a backup of a different campaign than `:id`
- **409** if any note, map, pin, or image in it belongs to another of the key's campaigns (ids are unique per key,
  as they are in one browser, so a backup can't overwrite another campaign's records). Two keys may store the same
  ids, e.g. after both imported the same backup file.
- **413** if it is larger than 50 MB, unzips to more than 100 MB, or would take the key past its quota
- **507** if it would take the whole server past its storage cap

## Database migrations

`migrate()` runs on every start. The database records how many migrations it has had in `schema_version`, and the
server runs the newer entries of `MIGRATIONS` in order, each in its own transaction under an advisory lock (so two
servers starting at once take turns). Migration 1 dropped the tables of the shared-token version, which had no
owners. **Later migrations must `ALTER` tables, never drop them, and a deployed migration is never edited.**

## Images in R2

With the `R2_*` settings, map images go to an R2 bucket and each `images` row holds the object's name (`object_key`)
instead of its bytes (migration 4; a CHECK says exactly one of the two is set). Without them, nothing changes. R2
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

The same file the app's **Export campaign** button makes:

```
campaign.json        { format: "ac-notes-campaign", version: 2, exportedAt, campaign, notes, maps, pins, images }
images/<id>.<ext>    one file per map image
```

The server unpacks it into tables and builds the zip again for downloads, with records sorted by id, so the same data
always gives the same file. The app's `src/db/backup.test.ts` runs this server's `backupFromZip` on an app export and
fails if anything comes back changed (a record gained a property the server doesn't store) or the template lists
differ; when that happens, add it to `backupFormat.ts`, `db.ts`, and a new migration in `migrate.ts`, and bump
`BACKUP_VERSION` in both places.

`test/fixtures/sample-campaign.zip` is the app's sample campaign (`src/sample/seed.ts`) as the app exported it. The tests
check that uploading it and downloading it again gives back exactly the same `campaign.json` and image files.
