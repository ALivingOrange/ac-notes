# AC Notes

## Overview

Approachable Campaign Notes, or AC Notes, is software for managing your TTRPG campaign notes.

## CURRENT STATUS: VERY WIP

## Trying it out

Open **Campaigns & backups** (the link at the bottom of the sidebar) and choose **Add the sample campaign**. It has
three nested maps (region, town, tavern) and linked notes of every template. From the same page you can export a
campaign to a .zip file and import it again, or back it up to the cloud and restore it from there.

The app works offline once it has loaded. Build it and serve it with `npm run build` and `npm run preview`, open it
once, then stop the server and reload.

**Deployed:** app at _(Vercel URL, added after deploying)_, cloud backup server at _(Render URL)_.

## Architecture

```mermaid
flowchart LR
  subgraph browser["Browser (works offline)"]
    ui["React UI"] --> repo["Repository layer<br/>src/db/"]
    repo --> idb[("IndexedDB<br/>(Dexie)")]
  end
  repo -- "backup zip over HTTPS,<br/>only on Back up / Restore" --> api["Cloud backup server<br/>server/ (Hono, Node)<br/>on Render"]
  api --> pg[("Postgres on Neon<br/>campaigns, notes, maps,<br/>pins, images")]
  vercel["Vercel<br/>(static hosting)"] -. "serves the app<br/>(a PWA)" .-> browser
```

- **Frontend** (repo root): Vite + React + TypeScript. All notes, maps, and pins live in the browser's IndexedDB, so
  the app is fast and works without a connection. A service worker caches the app for offline use.
- **Backend** (`server/`): a small Node server (Hono) that keeps a copy of whole campaigns in **Postgres**. The user
  pushes a campaign with **Back up to cloud** and pulls it with **Restore**; nothing syncs in the background. The
  data sent is the same .zip the Export button makes, and the server stores it in tables that mirror the data model.
- **Access control**: there are no user accounts. The server has one shared secret (`SYNC_TOKEN`), which the user
  types into the Campaigns & backups page once.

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

Cloud backup is off unless the app is built with `VITE_SYNC_URL`. To use a local server, copy `.env.example` to
`.env.local` (it points at `http://localhost:8787`) and restart `npm run dev`.

### The cloud backup server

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
cp .env.example .env   # then set SYNC_TOKEN, e.g. to the output of: openssl rand -hex 24
npm run dev            # http://localhost:8787 (creates its tables on start)
npm run typecheck
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:55432/ac_notes_test npm test
```

The tests empty the database in `TEST_DATABASE_URL`, so never point it at real data. See [server/README.md](server/README.md)
for the API.

### Environment variables

| Where | Name | What it is |
|---|---|---|
| App (build time) | `VITE_SYNC_URL` | The server's URL, e.g. `https://ac-notes-server.onrender.com`. Unset: no cloud backup. |
| Server | `DATABASE_URL` | Postgres connection string (Neon's, with `sslmode=require`). |
| Server | `SYNC_TOKEN` | Shared secret the app sends as `Authorization: Bearer …`. At least 16 characters. |
| Server | `CLIENT_ORIGIN` | The app's URL, e.g. `https://ac-notes.vercel.app` (comma-separated for several). |
| Server | `PORT` | Port to listen on. Render sets it; 8787 by default. |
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
   (e.g. `https://ac-notes.vercel.app`). The app works already; its Cloud backup section says it isn't set up.
3. **Render (server).** At [render.com](https://render.com), choose **New → Blueprint** and pick the repository.
   Render reads `render.yaml` and asks for `DATABASE_URL` (from step 1) and `CLIENT_ORIGIN` (the Vercel URL from
   step 2, no trailing slash). It generates `SYNC_TOKEN`. When the deploy finishes, open
   `https://<service>.onrender.com/api/health`; it should say `{"ok":true}`.
4. **Connect them.** In Vercel, add the environment variable `VITE_SYNC_URL` = the Render URL, then redeploy (Vite
   reads it at build time). In the app, open **Campaigns & backups**, paste `SYNC_TOKEN` (from the Render dashboard,
   under Environment), and press **Show cloud backups**.
5. **Smoke test.** Add the sample campaign, back it up, clear the site's data in the browser (or use another browser),
   restore it, and check that the maps, pins, and links came back. Also check that the app still installs and works
   offline.

Render's free server sleeps after about 15 minutes without requests, so the first request after that takes up to a
minute; the app says so while it waits. Vercel's preview deployments have other URLs, so the server refuses them
unless they're added to `CLIENT_ORIGIN`.
