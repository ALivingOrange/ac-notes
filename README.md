# AC Notes

## Overview

Approachable Campaign Notes, or AC Notes, is software for managing your TTRPG campaign notes.

## CURRENT STATUS: VERY WIP

## Trying it out

Open **Campaigns & backups** (the link at the bottom of the sidebar) and choose **Add the sample campaign**. It has
seven nested maps (world, continent, country, region, town, tavern, cellar) and linked NPCs, locations, factions, items, and sessions. From the same page you can export a
campaign to a .zip file and import it again, or back it up online and restore it on another computer. The first
online backup gives you a **backup key**: save it (or copy the link for another computer), because it's what gets
your backups back, and nobody can recover it for you.

The app works offline once it has loaded. Build it and serve it with `npm run build` and `npm run preview`, open it
once, then stop the server and reload.

**Deployed:** app at _(Vercel URL, added after deploying)_, online backup server at _(Render URL)_.

## Architecture

```mermaid
flowchart LR
  subgraph browser["Browser (works offline)"]
    ui["React UI"] --> repo["Repository layer<br/>src/db/"]
    repo --> idb[("IndexedDB<br/>(Dexie)")]
  end
  repo -- "backup zip over HTTPS,<br/>only on Back up / Restore" --> api["Online backup server<br/>server/ (Hono, Node)<br/>on Render"]
  api --> pg[("Postgres on Neon<br/>owners, campaigns, notes,<br/>maps, pins, images")]
  vercel["Vercel<br/>(static hosting)"] -. "serves the app<br/>(a PWA)" .-> browser
```

- **Frontend** (repo root): Vite + React + TypeScript. All notes, maps, and pins live in the browser's IndexedDB, so
  the app is fast and works without a connection. A service worker caches the app for offline use.
- **Backend** (`server/`): a small Node server (Hono) that keeps a copy of whole campaigns in **Postgres**. The user
  pushes a campaign with **Back up online** and pulls it with **Restore**; nothing syncs in the background. The
  data sent is the same .zip the Export button makes, and the server stores it in tables that mirror the data model.
- **Access control**: there are no accounts or passwords. The first backup asks the server for a random **backup
  key**, which the browser keeps and sends with every request. The server stores only a hash of it, and each key
  sees only its own backups. Using the same key on another computer (by pasting it or opening its link) brings the
  backups there. Storage quotas and a limit on new keys per hour keep the free database from filling up.

See [docs/architecture.md](docs/architecture.md) for the data flow, the database schema, and why it's built this way.

## Development

Requires Node.js 22.12 or newer.

### The app

```sh
npm install
npm run dev        # start the dev server (http://localhost:5173)
npm run typecheck  # TypeScript, strict mode
npm test           # run the Vitest suite once (npm run test:watch to keep it running)
npm run build      # type-check, then build the offline-ready PWA into dist/
npm run preview    # serve the production build locally
```

Online backup is off (its section is hidden) unless the app is built with `VITE_SYNC_URL`. To use a local server,
copy `.env.example` to `.env.local` (it points at `http://localhost:8787`) and restart `npm run dev`.

### Importing an Obsidian vault

In the app, **Campaigns & backups → Import Obsidian folder…** makes a new campaign from a vault folder. First it
shows every note in a column for the template it picked; drag notes (or a whole folder) to another column to change
their template before importing. The same importer runs from the command line, which also prints what it did
with every note:

```sh
npm run import-obsidian -- <vault folder> [--name "Campaign name"] [--out file.zip]
```

That writes a campaign backup .zip; import it with **Import from .zip…**. Templates come from a note's `type:` property, tags,
folder names (`NPCs/`, `Locations/`, `History/`, ...), session-like file names, or telling field names, and anything else
becomes a blank note. `[[wikilinks]]` and `[text](Note.md)` links become real links, and fields like `location:`
or `**Leader:** [[Someone]]` fill the template's fields. Maps and images aren't imported. The script runs the
TypeScript directly, so it needs Node 22.18 or newer.

### The online backup server

The server needs Postgres. The easiest local one is a container (Docker works the same as Podman):

```sh
podman run -d --name ac-notes-pg -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=ac_notes \
  -p 127.0.0.1:55432:5432 docker.io/library/postgres:16
podman exec ac-notes-pg createdb -U postgres ac_notes_test   # a second database, for the tests
```

Then:

```sh
cd server
npm install
cp .env.example .env
npm run dev            # http://localhost:8787 (creates or updates its tables on start)
npm run typecheck
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:55432/ac_notes_test npm test
```

The tests empty the database in `TEST_DATABASE_URL`, so never point it at real data. See [server/README.md](server/README.md)
for the API.

### Environment variables

| Where | Name | What it is |
|---|---|---|
| App (build time) | `VITE_SYNC_URL` | The server's URL, e.g. `https://ac-notes-server.onrender.com`. Unset: no online backup. |
| Server | `DATABASE_URL` | Postgres connection string (Neon's, with `sslmode=require`). |
| Server | `CLIENT_ORIGIN` | The app's URL, e.g. `https://ac-notes.vercel.app` (comma-separated for several). |
| Server | `PORT` | Port to listen on. Render sets it; 8787 by default. |
| Server (optional) | `OWNER_QUOTA_MB` | Storage per backup key. 100 by default. |
| Server (optional) | `TOTAL_QUOTA_MB` | Storage for all keys together; keep it under the database's limit. 400 by default. |
| Server (optional) | `KEYS_PER_HOUR` | New backup keys per hour, for everyone together. 60 by default. |
| Server tests | `TEST_DATABASE_URL` | A Postgres database the tests may empty. |

## Continuous integration and deployment

- **CI**: [.github/workflows/ci.yml](.github/workflows/ci.yml) runs on every push and pull request. The `client` job
  type-checks, tests, and builds the app. The `server` job starts a Postgres 16 container and runs the server's
  type-check, tests (against that real database), and build.
- **CD**: Vercel deploys the app, and Render deploys the server, from `main` through their GitHub integrations.
  Render waits for CI to pass first (`autoDeployTrigger: checksPass` in [render.yaml](render.yaml)).

### Deploying (one-time setup)

All three services have free plans; choose the free one at every step (for Render, `render.yaml` already says
`plan: free`).

1. **Neon (database).** Create a project at [neon.tech](https://neon.tech) in **AWS US West 2 (Oregon)**, next to the
   server. On the dashboard, choose **Connect** and copy the connection string (`postgresql://…?sslmode=require…`).
   The server creates its tables the first time it starts.
2. **Vercel (app).** Import the GitHub repository at [vercel.com](https://vercel.com). Vercel detects Vite; keep the
   root directory `/`, build command `npm run build`, and output directory `dist`. Deploy, then note the URL
   (e.g. `https://ac-notes.vercel.app`). The app works already, without its Online backup section.
3. **Render (server).** At [render.com](https://render.com), choose **New → Blueprint** and pick the repository.
   Render reads `render.yaml` and asks for `DATABASE_URL` (from step 1) and `CLIENT_ORIGIN` (the Vercel URL from
   step 2, no trailing slash). When the deploy finishes, open `https://<service>.onrender.com/api/health`; it should
   say `{"ok":true}`.
4. **Connect them.** In Vercel, add the environment variable `VITE_SYNC_URL` = the Render URL, then redeploy (Vite
   reads it at build time). There is nothing to paste into the app: the first backup makes a backup key.
5. **Smoke test.** Add the sample campaign and press **Back up “…” online**. Copy the link for another computer,
   open it in another browser, use the key, press **Show my online backups**, and restore. Check that the maps, pins,
   and links came back. Also check that the app still installs and works offline.

Render's free server sleeps after about 15 minutes without requests, so the first request after that takes up to a
minute; the app says so while it waits. Vercel's preview deployments have other URLs, so the server refuses them
unless they're added to `CLIENT_ORIGIN`.

**Upgrading from the shared-token version.** The first deploy with backup keys runs database migration 1, which
deletes the backups stored by the earlier version (they had no owners). Back up again from the app afterwards. The
server no longer reads `SYNC_TOKEN`; you can delete it from the Render dashboard (leaving it is harmless).
