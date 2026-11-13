# Development

Requires Node.js 22.12 or newer. For how the pieces fit together, see [architecture.md](architecture.md); for
hosting, see [deployment.md](deployment.md).

## The app

```sh
npm install
npm run dev        # start the dev server (http://localhost:5173)
npm run typecheck  # TypeScript, strict mode
npm run lint       # ESLint, for the app and the server
npm run format     # Prettier rewrites files in place (npm run format:check only reports)
npm test           # run the Vitest suite once (npm run test:watch to keep it running)
npm run build      # type-check, then build the offline-ready PWA into dist/
npm run preview    # serve the production build locally
```

Prettier (`.prettierrc.json`: single quotes, 120 columns) formats the code, JSON, YAML, and CSS of both the app and
the server; Markdown is left as written (`.prettierignore`). ESLint (`eslint.config.js`) runs the recommended
JavaScript and TypeScript rules everywhere and the React hooks rules on `src/`; it is not type-aware, so it needs
nothing installed in `server/`. Both are run from the root, also for the server's code, and CI runs both. A rule broken
on purpose gets `// eslint-disable-next-line <rule> -- <why>` on the line before.

Most tests run in Node. Component tests (`src/components/**/*.test.tsx`) render with React Testing Library in jsdom:
each such file starts with `// @vitest-environment jsdom`, so the other tests keep the Node environment. They use the
same fake-indexeddb database, emptied before every test, and real timers, so an autosave test types, then waits for
the 500 ms debounce with `waitFor`. `src/test/renderApp.tsx` renders the whole app at a URL (`renderApp`) or one
component (`renderWithUser`), and fills in the browser features jsdom lacks.

To check that the app works offline, run `npm run build` and `npm run preview`, open it once, then stop the server
and reload.

Online backup is off (its section is hidden) unless the app is built with `VITE_SYNC_URL`. To use a local server,
copy `.env.example` to `.env.local` (it points at `http://localhost:8787`) and restart `npm run dev`.

## Importing a folder of notes from the command line

The importer behind **Campaigns & backups → Import folder…** also runs from the command line, which prints
what it did with every note:

```sh
npm run import-folder -- <folder> [--name "Campaign name"] [--out file.zip]
```

The folder can be an Obsidian vault, a Logseq graph, a Notion export, or any folder of `.md` / `.txt` files. That writes a campaign backup .zip; import it in the app with **Import from .zip…**. Tags (`tags:`, `tags::`, `#tag`) become note tags. Templates come from a note's
`type:` property, tags, folder names (`NPCs/`, `Locations/`, `History/`, ...), session-like file names, or telling
field names, and anything else becomes a blank note. `[[wikilinks]]` and `[text](Note.md)` links become real links,
and fields like `location:` or `**Leader:** [[Someone]]` fill the template's fields. Images in a Maps folder, or
linked from a location note, become maps. The script runs the TypeScript directly, so it needs Node 22.18 or newer.

## A large campaign, for performance checks

`scripts/generate-large-vault.ts` writes a made-up folder of notes (3000 notes with links, fields, and aliases, and 200 small
map images by default; the same every time), which the importer turns into a backup .zip:

```sh
node scripts/generate-large-vault.ts /tmp/large-vault [--notes 3000] [--maps 200]
npm run import-folder -- /tmp/large-vault --name Large --out /tmp/large.zip
```

## The online backup server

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

The tests empty the database in `TEST_DATABASE_URL`, so never point it at real data. See
[server/README.md](../server/README.md) for the API.

## Environment variables

| Where | Name | What it is |
|---|---|---|
| App (build time) | `VITE_SYNC_URL` | The server's URL, e.g. `https://ac-notes-server.onrender.com`. Unset: no online backup. |
| App (build time) | `VITE_BUG_REPORT_EMAIL` | Where bug reports are emailed. Everyone using the app can see it. Unset: reports can only be copied. |
| Server | `DATABASE_URL` | Postgres connection string (Neon's, with `sslmode=require`). |
| Server | `CLIENT_ORIGIN` | The app's URL, e.g. `https://ac-notes.vercel.app` (comma-separated for several). |
| Server | `PORT` | Port to listen on. Render sets it; 8787 by default. |
| Server (production) | `EMAIL_RELAY_URL`, `EMAIL_RELAY_SECRET` | The email relay (`server/email-relay/Code.gs`). Unset: emails print to the console, which is enough locally. With `NODE_ENV=production`, the server won't start without them. |
| Server (optional) | `APP_URL` | Where the links in emails point. The first `CLIENT_ORIGIN` by default. |
| Server (optional) | `OWNER_QUOTA_MB` | Storage per account. 40 by default. |
| Server (optional) | `TOTAL_QUOTA_MB` | Storage for all accounts together; keep it under the database's (or bucket's) limit. 400 by default, 8000 with R2. |
| Server (optional) | `FREE_SLOTS` | How many accounts get online storage; the rest wait for a slot. By default `TOTAL_QUOTA_MB / OWNER_QUOTA_MB` rounded down (10, or 200 with R2), so every slot's quota exists. |
| Server (optional) | `OWNER_RECORDS_QUOTA_MB` | Records (everything but images) per account, which always go to Postgres. 10 by default. |
| Server (optional) | `RECORDS_QUOTA_MB` | Bytes kept in Postgres for all accounts together (records, and images when there's no R2). 400 by default. |
| Server (optional) | `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` | Keep map images in a Cloudflare R2 bucket instead of Postgres. All four or none. |
| Server (optional) | `SIGNUPS_PER_HOUR` | New accounts per hour, for everyone together. 60 by default. |
| Server (optional) | `EMAILS_PER_DAY` | Emails per day, for everyone together, counted in the database so restarts don't reset it. 90 by default. |
| Server tests | `TEST_DATABASE_URL` | A Postgres database the tests may empty. |
