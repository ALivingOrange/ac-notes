# AC Notes cloud backup server

Keeps copies of whole campaigns in Postgres, so a campaign can be restored in another browser or after a browser's
data is cleared. The app stays offline-first: it only talks to this server when the user presses **Back up to
cloud** or **Restore** on the Campaigns & backups page.

How to run it locally, the environment variables, and how it's deployed are in the [main README](../README.md).

## Files

| File | What it does |
|---|---|
| `src/index.ts` | Starts the server: reads the settings, creates the tables, listens. |
| `src/config.ts` | Reads and checks the environment variables. |
| `src/app.ts` | The routes (Hono), access control, CORS, and the upload size limit. |
| `src/db.ts` | Every database query (the repository layer). |
| `src/migrate.ts` | The tables. Safe to run again; runs on every start. |
| `src/backupFormat.ts` | Reads, checks, and writes the backup zip, compatibly with the app's `src/db/backup.ts`. |
| `test/` | Vitest tests. `api.test.ts` runs against a real Postgres (`TEST_DATABASE_URL`). |

## API

Every route except the health check needs `Authorization: Bearer <SYNC_TOKEN>`. Errors are JSON:
`{ "error": "<message for the user>" }`.

| Method | Path | Request | Response |
|---|---|---|---|
| GET | `/api/health` | | `{ "ok": true }` |
| GET | `/api/campaigns` | | `[{ id, name, exportedAt, updatedAt, sizeBytes, noteCount, mapCount }]`, by name |
| GET | `/api/campaigns/:id` | | The campaign's backup zip (`application/zip`), or 404 |
| PUT | `/api/campaigns/:id` | A backup zip (at most 50 MB) | The campaign's summary, as in the list |
| DELETE | `/api/campaigns/:id` | | 204, or 404 |

A PUT replaces everything stored for that campaign, in one transaction. It is refused with:

- **400** if the body isn't a valid backup, or is a backup of a different campaign than `:id`
- **409** if any note, map, pin, or image in it belongs to another stored campaign (ids are unique across the
  server, as they are in the app, so a backup can't overwrite another campaign's records)
- **413** if it is larger than 50 MB

## The backup zip

The same file the app's **Export campaign** button makes:

```
campaign.json        { format: "ac-notes-campaign", version: 1, exportedAt, campaign, notes, maps, pins, images }
images/<id>.<ext>    one file per map image
```

The server unpacks it into tables and builds the zip again for downloads, with records sorted by id, so the same data
always gives the same file. The app's `src/db/backup.test.ts` fails if a record gains a property the server doesn't
store; when that happens, add it to `backupFormat.ts`, `migrate.ts`, and `db.ts`, and bump `BACKUP_VERSION` in both
places.

`test/fixtures/sample-campaign.zip` is the app's sample campaign (`src/db/seed.ts`) as the app exported it. The tests
check that uploading it and downloading it again gives back exactly the same `campaign.json` and image files.
