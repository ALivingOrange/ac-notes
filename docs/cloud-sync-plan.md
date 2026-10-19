# Plan: backend, database, CI, deployment

> Historical: this is the plan the first version of cloud backup was built from. Access control has since changed
> from the shared `SYNC_TOKEN` to per-person backup keys; see "Server (online backup)" in `CLAUDE.md` and
> `docs/architecture.md`.

## Why this work exists

The class requires:

1. A backend server, a frontend, and data persisted in a database
2. Code on GitHub with a clean project structure
3. Deployment to a cloud service, plus continuous integration

Before this work the app was frontend-only (Vite + React + TS, Dexie/IndexedDB, PWA), with no CI and no
deployment. The remote is `https://github.com/ALivingOrange/ac-notes.git`; work happens on `PhasePlan`, and `main`
is the PR target.

## Approach: cloud backup/sync ("option 1")

The app stays offline-first, with IndexedDB as the working copy. A small server stores a copy of each campaign in
Postgres, and the user pushes or pulls it with an explicit button. This keeps every invariant in CLAUDE.md and
reuses the existing backup code in `src/db/backup.ts`:

- `exportCampaign(campaignId)` produces the zip bytes (`campaign.json` + `images/<id>.<ext>`)
- `backupFromZip(bytes)` parses and validates a zip → `CampaignBackup`
- `importCampaign(backup)` writes it to IndexedDB and rebuilds LinkIndex (it replaces a campaign with the same id
  and refuses ids that belong to another campaign)

So **the wire format is the existing backup zip**. The client uploads the zip, and the server unpacks it into
tables. On download the server rebuilds a zip, and the client feeds it to `backupFromZip` → `importCampaign`.

## Decisions (approved 2026-10-18)

1. Option 1 and the stack change. CLAUDE.md now says network calls happen only on explicit Sync/Restore, and has
   a Server section.
2. Server dependencies: `hono` + `@hono/node-server`, `pg`, `fflate`; dev deps `tsx`, `typescript`, `vitest`,
   `@types/pg`, `@types/node`.
3. Hosting: frontend on **Vercel**; server on **Render** (free web service); database on **Neon** (free Postgres).
   Not Vercel serverless for the API, because its ~4.5 MB request body limit is too small for map images. Not
   Render Postgres, because the free one expires after 30 days.
4. Access control: one shared secret, `SYNC_TOKEN`, as a server env var. The user types it once on the Campaigns &
   backups page; the client keeps it in localStorage and sends `Authorization: Bearer <token>`.
5. Database schema: **split tables** (campaigns, notes, maps, pins, images) whose columns mirror the data model,
   rather than one manifest blob.

Small changes from the first draft of this plan:

- Server tests read `TEST_DATABASE_URL`, not `DATABASE_URL`, and empty the tables between tests. A separate name
  means running the tests can't wipe the real database by accident.
- The client loads the list of cloud backups when the user asks for it, not when the page opens, so the app makes
  no network call the user didn't ask for.
- Record ids are globally unique on the server too: a PUT whose notes/maps/pins/images already belong to another
  campaign is refused with 409, like `importCampaign` refuses them.

## Repo layout

The frontend stays at the repo root. Added:

```
server/
  package.json        own deps and scripts (dev, build, start, test, typecheck)
  tsconfig.json       type-checks src/ and test/
  tsconfig.build.json compiles src/ to dist/
  src/
    index.ts          starts the HTTP server (reads PORT, DATABASE_URL, SYNC_TOKEN, CLIENT_ORIGIN)
    app.ts            routes (exported separately so tests can call them without a port)
    db.ts             pg Pool + query functions (the server's repository layer)
    backupFormat.ts   unzip / validate / rezip (format "ac-notes-campaign", version 1)
    migrate.ts        creates tables (idempotent; runs on startup)
  test/
.github/workflows/ci.yml
render.yaml           Render blueprint for the server
docs/                 this file, and the architecture note
```

The server doesn't import from `../src`, because the client code depends on Dexie and the DOM. It duplicates the
few manifest types it needs, with a comment pointing to `src/db/backup.ts`.

## API

All routes except `/api/health` need `Authorization: Bearer <SYNC_TOKEN>`.

| Method | Path | Body / response |
|---|---|---|
| GET | `/api/health` | `{ ok: true }` (Render's health check, and a quick smoke test) |
| GET | `/api/campaigns` | `[{ id, name, exportedAt, updatedAt, sizeBytes, noteCount, mapCount }]` |
| GET | `/api/campaigns/:id` | the backup zip (`application/zip`) |
| PUT | `/api/campaigns/:id` | the backup zip as the body; 400 if invalid or if the manifest's campaign id ≠ `:id` |
| DELETE | `/api/campaigns/:id` | 204 |

PUT replaces the campaign and its records in one transaction. The body limit is 50 MB. CORS allows only
`CLIENT_ORIGIN` (a comma-separated list, so a local dev origin can be added).

## Client

- `src/db/cloudSync.ts` (repository layer): `listCloudCampaigns()`, `pushCampaign(id)`, `pullCampaign(id, …)`,
  `deleteCloudCampaign(id)`. The base URL comes from `import.meta.env.VITE_SYNC_URL`, the token from localStorage
  via `src/lib/preferences.ts`.
- `src/components/CampaignPage.tsx`: a "Cloud backup" section with the token field, "Back up to cloud", and the
  list of cloud backups with Restore and Delete. It is disabled with a short message when `VITE_SYNC_URL` is unset
  or the browser is offline, and shows "waking the server" while Render's free tier starts up.

## CI

`.github/workflows/ci.yml` runs on every push and pull request:

- `client`: Node 22, `npm ci`, `npm run typecheck`, `npm test`, `npm run build`
- `server`: a `postgres:16` service container; `npm ci`, `npm run typecheck`, `npm test` in `server/`, against
  that real Postgres

Deployment is continuous through the hosts' GitHub integrations: Vercel and Render both auto-deploy `main`.

## Deployment checklist (dashboard steps)

See the README's "Deploying" section, which has the exact settings.

1. **Neon**: create a project and copy the connection string (`DATABASE_URL`, with `sslmode=require`).
2. **Render**: create the web service from `render.yaml` (or by hand: root dir `server`, build
   `npm ci --include=dev && npm run build`, start `npm start`, health check `/api/health`). Set `DATABASE_URL`,
   `SYNC_TOKEN` and `CLIENT_ORIGIN` (the Vercel URL).
3. **Vercel**: import the repo with framework Vite, root dir `/`, output `dist`. Set `VITE_SYNC_URL` to the Render
   URL. Check that the PWA still installs and works offline.
4. Smoke test: back up the sample campaign, clear site data, restore it, and check that maps, pins and links come
   back.

Gotchas: Render's free tier sleeps, so the first request takes about 30–60 s. Workbox must not cache the API; it's
on a different origin, so the default config is fine, but don't add runtime caching for it.

## Order of work

1. Decisions, CLAUDE.md
2. CI workflow, client job
3. Server: health route, migrations, db layer, backup format, tests against Postgres; server job in CI
4. Client `cloudSync.ts` and the Campaigns page UI, with tests
5. Deploy and smoke test (dashboard steps)
6. Docs: README (architecture, running locally, env vars, deployed URL); merge `PhasePlan` → `main`
