# Development

Requires Node.js 22.12 or newer. For how the pieces fit together, see [architecture.md](architecture.md); for
hosting, see [deployment.md](deployment.md).

## The app

```sh
npm install
npm run dev        # start the dev server (http://localhost:5173)
npm run typecheck  # TypeScript, strict mode
npm test           # run the Vitest suite once (npm run test:watch to keep it running)
npm run build      # type-check, then build the offline-ready PWA into dist/
npm run preview    # serve the production build locally
```

To check that the app works offline, run `npm run build` and `npm run preview`, open it once, then stop the server
and reload.

Online backup is off (its section is hidden) unless the app is built with `VITE_SYNC_URL`. To use a local server,
copy `.env.example` to `.env.local` (it points at `http://localhost:8787`) and restart `npm run dev`.

## Importing an Obsidian vault from the command line

The importer behind **Campaigns & backups → Import Obsidian folder…** also runs from the command line, which prints
what it did with every note:

```sh
npm run import-obsidian -- <vault folder> [--name "Campaign name"] [--out file.zip]
```

That writes a campaign backup .zip; import it in the app with **Import from .zip…**. Templates come from a note's
`type:` property, tags, folder names (`NPCs/`, `Locations/`, `History/`, ...), session-like file names, or telling
field names, and anything else becomes a blank note. `[[wikilinks]]` and `[text](Note.md)` links become real links,
and fields like `location:` or `**Leader:** [[Someone]]` fill the template's fields. Images in a Maps folder, or
linked from a location note, become maps. The script runs the TypeScript directly, so it needs Node 22.18 or newer.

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

Without `BREVO_API_KEY`, the server prints its emails to the console instead of sending them. To confirm a local
account's email or reset its password, open the link from the `npm run dev` output. Starting the server migrates
the database in `DATABASE_URL`, and migration 4 deletes any backups made with the old backup keys.

## Environment variables

| Where | Name | What it is |
|---|---|---|
| App (build time) | `VITE_SYNC_URL` | The server's URL, e.g. `https://ac-notes-server.onrender.com`. Unset: no online backup. |
| Server | `DATABASE_URL` | Postgres connection string (Neon's, with `sslmode=require`). |
| Server | `CLIENT_ORIGIN` | The app's URL, e.g. `https://ac-notes.vercel.app` (comma-separated for several). |
| Server | `PORT` | Port to listen on. Render sets it; 8787 by default. |
| Server | `BREVO_API_KEY` | Brevo API key for sending email. Unset: emails are printed to the console instead. |
| Server | `EMAIL_FROM` | The sender address verified in Brevo. Needed when `BREVO_API_KEY` is set. |
| Server (optional) | `APP_URL` | Where the links in emails point. The first `CLIENT_ORIGIN` by default. |
| Server (optional) | `OWNER_QUOTA_MB` | Storage per account. 20 by default. |
| Server (optional) | `TOTAL_QUOTA_MB` | Storage for all accounts together; keep it under the database's limit. 400 by default. |
| Server (optional) | `SIGNUPS_PER_HOUR` | New accounts per hour, for everyone together. 60 by default. |
| Server (optional) | `EMAILS_PER_DAY` | Emails per day, for everyone together; keep it under Brevo's 300. 250 by default. |
| Server tests | `TEST_DATABASE_URL` | A Postgres database the tests may empty. |
