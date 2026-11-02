# AC Notes online backup server

Keeps copies of whole campaigns in Postgres, so a campaign can be restored in another browser or after a browser's
data is cleared. The app stays offline-first: it only talks to this server when the user presses a button in the
Online backup section of the Campaigns & backups page, such as **Back up online** or **Restore**.

How to run it locally, the environment variables, and how it's deployed are in [docs/development.md](../docs/development.md) and
[docs/deployment.md](../docs/deployment.md).

## Files

| File | What it does |
|---|---|
| `src/index.ts` | Starts the server: reads the settings, migrates the database, listens. |
| `src/config.ts` | Reads and checks the environment variables. |
| `src/app.ts` | The routes (Hono), session checks, CORS, the rate limits, and the upload size limit. |
| `src/accounts.ts` | The rules for usernames and email addresses. |
| `src/passwords.ts` | Password rules, and scrypt hashing and checking. |
| `src/tokens.ts` | Makes and hashes session tokens and the tokens in emailed links. |
| `src/mailer.ts` | Sends email through the email relay, or prints it to the console without one. |
| `src/db.ts` | Every database query (the repository layer), including the storage quotas. |
| `src/migrate.ts` | The tables, as numbered migrations. Safe to run again; runs on every start. |
| `src/backupFormat.ts` | Reads, checks, and writes the backup zip, compatibly with the app's `src/db/backup.ts`. |
| `email-relay/Code.gs` | The email relay: a Google Apps Script web app that sends the server's emails from Gmail. |
| `test/` | Vitest tests. `api.test.ts` and `accounts.test.ts` run against a real Postgres (`TEST_DATABASE_URL`). |

## Accounts

Backups belong to an **account** (a row of `owners`): a username, an email, and a password. Signing up or logging in
returns a **session token**, which the app keeps and sends as `Authorization: Bearer <token>`. Whoever sends a
session's token can see and change that account's backups, and nobody else's.

- Usernames are 3–30 letters, digits, `_` and `-`; emails get only a rough check (the confirmation email is the real
  one). Both are unique ignoring case. Logging in takes either.
- Passwords are 8–200 characters, not the username, and stored only as a scrypt hash (`scrypt$N$r$p$salt$hash`).
- Tokens are 256 random bits (43 characters of base64url). The server stores only their SHA-256: sessions in
  `sessions`, the tokens in emailed links in `email_tokens`. A session ends after 90 days unused.
- An account must confirm its email (the link in the sign-up email, valid 24 hours) before it can upload. A
  password reset link is valid for an hour. Each link works once. The links open the app at
  `<APP_URL>/#/verify-email/<token>` and `#/reset-password/<token>`, which post the token back.
- Every campaign, note, map, pin, and image row has an `owner_id`, and every query filters on it. Another account's
  campaign is simply "not found".
- Emails are sent by the email relay (`email-relay/Code.gs`), an Apps Script web app in the project's Gmail
  account: the server POSTs `{ secret, to, subject, text }` to `EMAIL_RELAY_URL` over HTTPS. Render's free plan
  blocks SMTP, so this is how the server reaches Gmail.
- Limits: 20 MB per account and 400 MB for the whole server (under Neon's free 0.5 GB); 60 sign-ups an hour and
  90 emails a day for everyone together (a free Gmail account's scripts may send 100); 5 emails an hour per account; 10 wrong passwords per username or email in
  15 minutes. See `.env.example` to change the configurable ones.

## API

Errors are JSON: `{ "error": "<message for the user>" }`. "Session" below means the route needs
`Authorization: Bearer <session token>`; without a known session it answers **401**. Requests with a body send JSON
(at most 10 KB), except the backup upload.

| Method | Path | Session | Request | Response |
|---|---|---|---|---|
| GET | `/api/health` | | | `{ "ok": true }` |
| POST | `/api/accounts` | | `{ username, email, password }` | 201 `{ token, account }`, and emails a confirmation link. 400 bad input, 409 taken, 429 past the hourly limit |
| POST | `/api/sessions` | | `{ login, password }` (username or email) | `{ token, account }`. 401 wrong, 429 after 10 wrong tries |
| DELETE | `/api/sessions/current` | ✓ | | 204: logs this session out |
| GET | `/api/accounts/me` | ✓ | | The account (below) |
| DELETE | `/api/accounts/me` | ✓ | `{ password }` | 204: deletes the account and all of its backups. 403 wrong password |
| POST | `/api/accounts/me/password` | ✓ | `{ currentPassword, newPassword }` | 204; logs out the account's other sessions. 403 wrong password |
| POST | `/api/accounts/me/verification` | ✓ | | 204: emails the confirmation link again. 400 if confirmed, 429 if too many or it couldn't be sent |
| POST | `/api/email-verifications` | | `{ token }` | 204: confirms the email. 400 unknown, used, or expired |
| POST | `/api/password-resets` | | `{ email }` | Always 202; emails a reset link if an account uses that email |
| POST | `/api/password-resets/complete` | | `{ token, newPassword }` | `{ token, account }`: sets the password, confirms the email, logs out other sessions |
| GET | `/api/campaigns` | ✓ | | `[{ id, name, exportedAt, updatedAt, sizeBytes, noteCount, mapCount }]`, by name |
| GET | `/api/campaigns/:id` | ✓ | | The campaign's backup zip (`application/zip`), or 404 |
| PUT | `/api/campaigns/:id` | ✓ | A backup zip (at most 50 MB) | The campaign's summary, as in the list |
| DELETE | `/api/campaigns/:id` | ✓ | | 204, or 404 |

An account is `{ username, email, emailVerified, createdAt, usedBytes, quotaBytes, campaignCount }`.

A PUT replaces everything the account stored for that campaign, in one transaction. It is refused with:

- **400** if the body isn't a valid backup, or is a backup of a different campaign than `:id`
- **403** if the account's email isn't confirmed yet
- **409** if any note, map, pin, or image in it belongs to another of the account's campaigns (ids are unique per
  account, as they are in one browser, so a backup can't overwrite another campaign's records). Two accounts may
  store the same ids, e.g. after both imported the same backup file.
- **413** if it is larger than 50 MB, unzips to more than 100 MB, or would take the account past its quota
- **507** if it would take the whole server past its storage cap

## Database migrations

`migrate()` runs on every start. The database records how many migrations it has had in `schema_version`, and the
server runs the newer entries of `MIGRATIONS` in order, each in its own transaction under an advisory lock (so two
servers starting at once take turns). Tests can stop at an older version with `migrate(pool, version)`. **Later
migrations must `ALTER` tables, never drop them, and a deployed migration is never edited.**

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
