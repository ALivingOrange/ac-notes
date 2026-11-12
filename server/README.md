# AC Notes online backup server

Keeps copies of whole campaigns in Postgres (with the map images optionally in a Cloudflare R2 bucket), so a campaign can be restored in another browser or after a browser's
data is cleared. The app stays offline-first: it only talks to this server when the user presses a button in the
Online backup section of the Campaigns & backups page, such as **Back up online** or **Restore**.

How to run it locally, the environment variables, and how it's deployed are in [docs/development.md](../docs/development.md) and
[docs/deployment.md](../docs/deployment.md).

## Files

| File | What it does |
|---|---|
| `src/index.ts` | Starts the server: reads the settings, migrates the database, runs the cleanups due, listens. |
| `src/cleanup.ts` | Cleans up free accounts left unused (see "Cleaning up free accounts"). |
| `src/config.ts` | Reads and checks the environment variables. |
| `src/app.ts` | The routes (Hono), session checks, CORS, the rate limits, and the upload size limit. |
| `src/clientSecret.ts` | Checks and hashes login secrets and recovery proofs (what the app sends instead of a password or recovery code). |
| `src/tokens.ts` | Makes and hashes session tokens and the tokens in emailed links. |
| `src/accounts.ts` | The rules for usernames and email addresses. |
| `src/mailer.ts` | Sends email through the relay (`email-relay/Code.gs`), or prints it for local development. |
| `src/db.ts` | Every database query (the repository layer), including the storage quotas, and the order of image store steps. |
| `src/imageStore.ts` | Where images go when R2 is set up: the R2 store (S3 API, signed with `aws4fetch`), and an in-memory one for tests. |
| `src/migrate.ts` | The tables, as numbered migrations. Safe to run again; runs on every start. |
| `src/backupFormat.ts` | Reads, checks, and writes the backup zip, compatibly with the app's `src/db/backup.ts`, and checks that its text is encrypted. |
| `scripts/stats.ts` | `npm run stats`: how full the server is, as counts only (see docs/deployment.md). |
| `test/` | Vitest tests. `api.test.ts` runs against a real Postgres (`TEST_DATABASE_URL`). |

## Accounts

An account (an **owner**) has a username, an email, and a password this server never sees. Whoever is logged in can see
and change that account's backups, and nobody else's.

- The app stretches the password (PBKDF2-SHA256) with a salt the server keeps, and derives a **login secret**, 64 lowercase
  hex characters. The server stores only its SHA-256 hash (`owners.login_hash`; see `clientSecret.ts` for why there's no slow
  hash here). The rules for choosing a password are in the app (`src/lib/accountRules.ts`).
- Logging in gives a random **session token**, sent as `Authorization: Bearer <token>`. Only its SHA-256 hash is stored
  (`sessions`). It ends after 90 days unused, or when the password changes.
- The email has to be confirmed before backing up, by a link holding a one-use token (`email_tokens`; the same goes for
  reset links, which last an hour).
- Every campaign, note, map, pin, and image row has an `owner_id`, and every query filters on it. Another account's
  campaign is simply "not found".
- Anyone can sign up, so the server limits how much they can store, counted unzipped: 40 MB per account, 400 MB for the whole
  server (under the 1 GB on Neon's free plan (check the Neon dashboard); 8000 MB with images in R2). Records (everything but images) always go to Postgres, so
  they are also capped at 10 MB per account and 400 MB kept in Postgres in all. It also allows 60 new accounts per hour for
  everyone together, and 90 emails per day (counted in `emails_sent`, so a restart doesn't reset it). See `.env.example`
  to change them.
- Only `FREE_SLOTS` accounts get online storage: by default as many as the server-wide cap holds at the full quota each
  (10, or 200 with R2). `owners.storage_granted_at` says when an account got its slot; until then it waits, and may log in,
  list, restore, and delete, but not back up. `grantFreeSlots` (in `db.ts`, under a server-wide advisory lock) gives free
  slots to confirmed accounts, those confirmed longest ago first. It runs on start, after an email is confirmed (by its link
  or a password reset), after an account is deleted, and when a waiting account is loaded or tries to back up. Locked and
  `none` accounts keep their slot; only deleting the account (by its owner, or by the cleanup below) frees it.
- A **paid** account (`owners.paid_until` in the future) backs up without a slot. It is never given one (a slot it got
  while free, it keeps), so paying never takes a slot from someone waiting. `storageGranted` in the account means "may
  store": a slot, or paid. When the paid time ends, the account is free again, and waits for a slot if it has none; its
  backups stay. The server-wide caps (507) apply to everyone.

### Cleaning up free accounts

So that slots go to people who use them, `cleanUpAccounts` (`cleanup.ts`) handles free accounts. There's no timer: it
runs on every start, and, since a server in use may not sleep and restart for weeks, after a request once 24 hours have
passed since the last run started (`cleanupScheduler`, not awaited, never two runs at once). An account is **paid** while `owners.paid_until` is in the future; there is no billing yet, so
it is set by hand (`UPDATE owners SET paid_until = '2027-01-01' WHERE username = '…'`). Paid accounts are skipped. The
periods are `CLEANUP_PERIODS` in `app.ts`.

1. **Unused, with backups**: no use for 6 months. A use is a login, any request with a session, or an upload
   (`owners.last_used_at`; requests write it at most every 10 minutes). The owner is emailed that the backups will be deleted
   on a date 30 days away unless they log in. The email counts against the daily cap; `unused_notice_at` is set only once
   it went, so a capped or failed email is tried again on a later run.
2. **30 days after the email**, with no use since, the backups are deleted with their images, as `purgeDueBackups` does,
   but the account and its keys stay. Any use before then clears `unused_notice_at` (`recordUse`). A use after the date
   doesn't: the backups are cleared first, as if the server had been awake.
3. **No backups for 30 days**: since sign-up, or since the last backup went (deleted by the owner, or by rule 2 or the end
   of a lock; `owners.no_backups_since`), and not used in the last hour, so a visit in progress isn't cut short. The
   account is deleted, without an email, confirmed or not, and its slot goes to the account that has waited longest.
   `accountDeleteAt` in the account says when.

Locked accounts are skipped, whichever key is locked: their own 30-day wait decides, and nothing replaces or deletes
their backups early. Each
step takes at most `CLEANUP_BATCH_SIZE` accounts per run, oldest first, and checks each one again under the owner's
lock, which uploads take too.

## End-to-end encryption

The server stores only ciphertext for what users write, and nothing that can decrypt it. All of the cryptography
is in the app (`src/lib/encryption.ts`, `src/db/backupEncryption.ts`, Web Crypto); the server only checks shapes.

- The password also gives the app a **wrap key**, and the **recovery code** (160 random bits, shown once, stored nowhere)
  gives it another, along with a **recovery proof** (`owners.recovery_hash` holds its SHA-256). Wrap keys never leave the
  browser. The app makes a random 256-bit **data key** and stores it here wrapped once for each
  (`owners.wrapped_data_key`, `owners.recovery_wrapped_data_key`). Only the app can unwrap them. The recovery copy is
  handed out only for the proof.
- A paid account may hold a second, **old key** (see "Paid accounts: two keys"). While it waits, only its old recovery
  copy is kept (`owners.old_recovery_wrapped_data_key`, with `old_recovery_hash`). Once its code turns up, the app
  wraps it with the newest data key instead (`owners.old_wrapped_data_key`), for its own place (`data key:old:<n>`),
  so it can't be swapped with any other wrapped key.
- The data key encrypts, with AES-256-GCM: the campaign's name; each note's title, aliases, body, and field values
  (link fields too); map titles; pin labels and web links; and image bytes. Text is stored as `e1:` + base64; an
  image is stored as its encrypted bytes. Each value is encrypted for its place (say, the body of note `<id>`), so
  swapping ciphertexts between rows or columns makes the restore fail instead of mixing data up.
- Still readable here: the username and email, whether and when an account got a free slot, whether it is paid, which
  key (a number, `key_generation`) encrypted each campaign, ids, timestamps, templates, field names, pin positions and the notes or maps pins point to,
  favorite/recent/active-session ids, image types, sizes, and counts. The tables and the zip format are the same as
  before encryption; only those values became ciphertext.
- **A PUT with plain text is refused (400).** `checkEncrypted` (in `backupFormat.ts`) checks that every value the
  app encrypts is `e1:` + base64, so an old or broken copy of the app can never get plain text stored. Image bytes
  can't be checked this way.

### Backup states

`backupState` says what can be done with an account's backups.

- **`ready`**: it has a data key, and backs up as usual.
- **`locked`**: the password was reset without the recovery code. `backups_delete_at` is 30 days away, and another such
  reset never moves it. The password's copy of the key is gone, and the recovery copy stays. Replacing or deleting backups,
  deleting the account, and changing the recovery code all answer **423**, checked under the owner's lock, so a break-in
  to the email can't destroy backups. There is deliberately no "delete now". The recovery code cancels it:
  `POST /api/accounts/me/recover`, or a later reset link with the code. Cancelling needs the proof, since this server can't
  tell a wrapped key from noise. A paid account goes on with a second key instead (see "Paid accounts: two keys").
- **`none`**: no data key and no backups, after the date passed or a no-code reset of an account with no backups. A PUT is
  refused (409), since nothing could open what it stored. The app makes a new key with `POST /api/accounts/me/data-key`.

`purgeDueBackups` deletes what is due, with its images, on start and when that owner logs in, loads their account, or uses a
reset link. An account left with no backups then falls under the cleanup's rule 3 (see "Cleaning up free accounts"). There's no timer, since the free server sleeps. A date in the past can't be cancelled.

### Paid accounts: two keys

Charging someone for storage they can't use for a month isn't acceptable, so a paid account that resets its password
without the recovery code backs up again at once, with a new data key and recovery code, while its old backups wait.

- **Numbers.** `owners.key_generation` is the newest key's number, and each campaign's `key_generation` names the key
  that encrypted it. The columns `wrapped_data_key`, `recovery_hash`, `recovery_wrapped_data_key`, and
  `backups_delete_at` (and `backupState`) are always about the newest key. The old key, if any, is number
  `key_generation - 1`, in the `old_*` columns.
- **Starting the new key.** The reset locks the newest key as for any account. Then the app asks for a new key
  (`POST /api/accounts/me/data-key`): for a paid account that holds only that one key, `setNewDataKey` moves the
  locked key's recovery hash and copy to `old_recovery_hash` and `old_recovery_wrapped_data_key`, its date to
  `old_backups_delete_at`, and stores the new key under the next number. The old copy isn't touched, so the old code
  still opens it. The CHECKs hold the old key to the same rules as the newest: its copy comes with its proof, it waits
  only with a date, and it either waits or is open.
- **During the wait.** New backups go under the new key. A campaign of the old key can't be replaced or deleted
  (**423**, saying until when, checked under the owner's lock), nor can the account be deleted. Listing shows it with
  `lockedUntil`, and it can be downloaded, which only gives ciphertext that the old key opens. A PUT may say which key
  the app used (`?keyGeneration=<n>`); it is refused (409) unless that is the newest, so a backup is never filed under
  a key that can't open it.
- **Cancelling.** The old code's proof cancels it (`POST /api/accounts/me/recover` with `oldWrappedDataKey`): the app
  wraps the old key with the newest, which it opens with the password, and the server keeps that in
  `old_wrapped_data_key` and drops the old proof, copy, and date. Both keys then stay: each campaign opens with the key
  it names, and the old code is no longer needed. Ids are unique per owner, so a campaign is only ever under one key; one
  backed up again simply moves to the newest. Once no campaign names the old key (all moved or deleted), it is dropped.
- **At the date**, only the old key's campaigns and its recovery copy are deleted; the newest key's are untouched.
- **At most two keys.** A reset without the code while the account already holds an old key (waiting or open) locks
  only the newest key, as for a free account, and `setNewDataKey` refuses a third (409). The old key keeps its own date.
  The old code can only be used while the newest key is open, since the newest key wraps it, and a reset link takes
  only the newest code (the recovery-key answers say `oldKey` so the app can tell the user).
- **When the paid time ends**, nothing stored changes: both keys, the wait, and the new backups stay. The account is
  then free (slots and cleanup apply, and a locked one is still left to its lock).

## API

Errors are JSON: `{ "error": "<message for the user>" }`. "Session" below means the route needs
`Authorization: Bearer <session token>`; without a known token it answers **401**. `<password>` is
`{ loginSecret, kdfSalt, kdfIterations }`, and `<new key>` is `{ wrappedDataKey, recoveryProof, recoveryWrappedDataKey }`.

| Method | Path | Session | Request | Response |
|---|---|---|---|---|
| GET | `/api/health` | | | `{ "ok": true }` |
| GET | `/api/status` | | | `{ slotsLeft, quotaBytes }`: free slots no account has yet (never below 0), and each account's quota in bytes |
| POST | `/api/accounts` | | `{ username, email, <password>, <new key> }` | 201 `{ token, account, emailSent }`, and emails a confirmation link (`emailSent` says whether it went). 400 if malformed, 409 if the username or email is taken, 429 past the hourly limit |
| POST | `/api/sessions/salt` | | `{ login }` | `{ kdfSalt, kdfIterations }`, made up for a login with no account |
| POST | `/api/sessions` | | `{ login, loginSecret }` | `{ token, account }`. 401 if wrong, 429 after 10 wrong tries in 15 minutes |
| DELETE | `/api/sessions/current` | ✓ | | 204: logs out |
| GET | `/api/accounts/me` | ✓ | | `{ username, email, emailVerified, createdAt, usedBytes, quotaBytes, usedRecordBytes, recordsQuotaBytes, campaignCount, wrappedDataKey, backupState, backupsDeleteAt, storageGranted, accountDeleteAt, keyGeneration, oldWrappedDataKey, oldBackupsDeleteAt, paid, paidUntil }`. `accountDeleteAt` is when a free account with no backups will be deleted (else null). `usedRecordBytes` and `recordsQuotaBytes` are the same for records alone (everything but images), which have their own quota. `storageGranted` is a slot or paid. `oldWrappedDataKey` and `oldBackupsDeleteAt` are the old key, open or waiting (see "Paid accounts: two keys") |
| DELETE | `/api/accounts/me` | ✓ | `{ loginSecret }` | 204: deletes the account and all its backups, and gives its slot to the account that has waited longest. 403 if wrong, 423 if locked (either key) |
| POST | `/api/accounts/me/password` | ✓ | `{ currentLoginSecret, <password>, wrappedDataKey }` (no key if the account has none) | 204: logs out other browsers. 403 if wrong, 409 if the key doesn't match the account's state |
| POST | `/api/accounts/me/data-key` | ✓ | `{ loginSecret, <new key> }` | 204. 403 if wrong, 409 unless the state is `none`, or `locked` on a paid account holding one key (which then keeps the locked one as its old key) |
| POST | `/api/accounts/me/recovery-key` | ✓ | `{ recoveryProof }` | `{ recoveryWrappedDataKey, keyGeneration, oldKey }`: the key that code opens, the newest or the old one. 403 if wrong |
| POST | `/api/accounts/me/recover` | ✓ | `{ loginSecret, recoveryProof, wrappedDataKey }` for the newest key, or `{ loginSecret, recoveryProof, oldWrappedDataKey }` for the old one | 204: cancels that key's deletion, and logs out other browsers. 403 if wrong, 409 if it isn't locked, the key sent doesn't fit, or (for the old key) the newest key is locked too |
| POST | `/api/accounts/me/recovery-code` | ✓ | `{ loginSecret, recoveryProof, recoveryWrappedDataKey }` | 204. 403 if wrong, 423 if locked, 409 if the state is `none` |
| POST | `/api/accounts/me/verification` | ✓ | | 204: emails the confirmation link again. 400 if already confirmed, 429 if over a limit |
| POST | `/api/email-verifications` | | `{ token }` | 204. 400 if the link doesn't work |
| POST | `/api/password-resets` | | `{ email }` | Always 202. Emails a link if there is such an account |
| POST | `/api/password-resets/recovery-key` | | `{ token, recoveryProof }` | `{ recoveryWrappedDataKey, keyGeneration, oldKey }`. 400 if the link doesn't work, 403 if the proof is wrong. Doesn't use up the link |
| POST | `/api/password-resets/complete` | | `{ token, <password>, recoveryProof, wrappedDataKey }` or `{ token, <password>, giveUpBackups: true }` | `{ token, account }`: logs out everywhere else. 400 if the link doesn't work, 403 if the proof is wrong (the link still works) |
| GET | `/api/campaigns` | ✓ | | `[{ id, name, exportedAt, updatedAt, sizeBytes, noteCount, mapCount, keyGeneration, lockedUntil }]` (`name` is encrypted; `lockedUntil` is when a locked one is deleted, else null) |
| GET | `/api/campaigns/:id` | ✓ | | The campaign's backup zip (`application/zip`), or 404 |
| PUT | `/api/campaigns/:id` | ✓ | An encrypted backup zip (at most 50 MB); optional `?keyGeneration=<n>`, the key it was encrypted with | The campaign's summary, as in the list |
| DELETE | `/api/campaigns/:id` | ✓ | | 204, or 404 |

A PUT replaces everything the account stored for that campaign, in one transaction. It is refused with:

- **400** if the body isn't a valid backup, is a backup of a different campaign than `:id`, or isn't encrypted
- **409** if any note, map, pin, or image in it belongs to another of the account's campaigns (ids are unique per account,
  as they are in one browser, so a backup can't overwrite another campaign's records). Two accounts may store the same
  ids, e.g. after both imported the same backup file.
- **400** if two images in it name the same file
- **413** if it is larger than 50 MB, unzips to more than 100 MB, has more than 1000 images or 40,000 notes, maps, and pins,
  has a `campaign.json` that unzips to more than 8 MB,
  or would take the account past its quota, or its records (without images) past theirs
- **403** if the email isn't confirmed, or the account is waiting for a free slot (paid accounts never are)
- **409** if `keyGeneration` isn't the account's newest key
- **423** if the backups are locked (see "Backup states"), or the stored copy of this campaign was made with an old key
  that waits for its code
- **429** if the account is busy with another change, or the server with another upload or restore (restores too)
- **507** if it would take the whole server past its storage cap, or what it keeps in Postgres past that cap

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
- **DELETE** (campaign or account), and the deletion at the end of a lock: under the owner's lock, note the objects, delete the rows, then the objects.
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
