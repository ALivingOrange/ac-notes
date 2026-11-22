# Deployment

The app is static files on Vercel; the online backup server runs on Render, with its Postgres database on Neon
and, optionally, its map images in a Cloudflare R2 bucket. It sends its emails through a Google Apps Script in a
Gmail account.
See [development.md](development.md) for the environment variables.

## Continuous integration and deployment

- **CI**: [.github/workflows/ci.yml](../.github/workflows/ci.yml) runs on every push and pull request. The `client`
  job lints and format-checks the whole repo (app and server), then type-checks, tests, and builds the app. The
  `server` job starts a Postgres 16 container and runs the server's type-check, tests (against that real database),
  and build.
- **CD**: Vercel deploys the app, and Render deploys the server, from `main` through their GitHub integrations.
  Render waits for CI to pass first (`autoDeployTrigger: checksPass` in [render.yaml](../render.yaml)).

## Deploying (one-time setup)

All of these services have free plans; choose the free one at every step (for Render, `render.yaml` already says
`plan: free`).

1. **Neon (database).** Create a project at [neon.tech](https://neon.tech) in **AWS US West 2 (Oregon)**, next to the
   server. On the dashboard, choose **Connect** and copy the connection string (`postgresql://…?sslmode=require…`).
   The server creates its tables the first time it starts.
2. **Vercel (app).** Import the GitHub repository at [vercel.com](https://vercel.com). Vercel detects Vite; keep the
   root directory `/`, build command `npm run build`, and output directory `dist`. Deploy, then note the URL
   (e.g. `https://ac-notes.vercel.app`). The app works already, without its Online backup section.
3. **Email relay (Google Apps Script).** Render's free plan blocks SMTP, so emails go through a small script in a
   Gmail account, which the server calls over HTTPS. Use a Gmail account made for the project: emails come from it.
   1. Signed in to that account, open [script.google.com](https://script.google.com) and make a **New project**.
      Replace its code with [server/email-relay/Code.gs](../server/email-relay/Code.gs).
   2. Make a secret, e.g. `openssl rand -base64 32`. In **Project Settings → Script properties**, add `SECRET` with
      that value.
   3. **Deploy → New deployment**, type **Web app**, execute as **Me**, access **Anyone**. Allow the permissions it
      asks for (Google warns that the app isn't verified: choose **Advanced → Go to … (unsafe)**; it is your own
      script). Copy the web app URL (`https://script.google.com/macros/s/…/exec`).
   4. After editing the script later, use **Deploy → Manage deployments → Edit → New version**, so the URL stays.

   A free Gmail account's scripts may send 100 emails a day. Mail from a plain Gmail address may land in spam; the
   app tells people to look there.
4. **Render (server).** At [render.com](https://render.com), choose **New → Blueprint** and pick the repository.
   Render reads `render.yaml` and asks for `DATABASE_URL` (from step 1), `CLIENT_ORIGIN` (the Vercel URL from
   step 2, no trailing slash), `EMAIL_RELAY_URL`, and `EMAIL_RELAY_SECRET` (from step 3). The links in emails point at
   `CLIENT_ORIGIN`; set `APP_URL` if they should go elsewhere. The server won't start without the relay settings, and its
   log says so. When the deploy finishes, open `https://<service>.onrender.com/api/health`; it should say `{"ok":true}`.
5. **Connect them.** In Vercel, add the environment variable `VITE_SYNC_URL` = the Render URL, then redeploy (Vite
   reads it at build time). To receive bug reports by email, also add `VITE_BUG_REPORT_EMAIL`. Everyone using the app can see this
   address, so use a project one rather than a personal one; a plus tag (`name+bugs@gmail.com`) makes them easy to filter.
6. **Smoke test.** In the Online backup section, create an account with a real address, and save the recovery code. Check
   that the confirmation email arrives (look in spam too) and its link works. If it doesn't arrive, the server's log says why
   (`The email relay answered …`). Add the sample campaign and back it up. In another browser, use **Forgot your password?**, follow
   the emailed link, enter the code and a new password, then **Show my online backups** and restore. Check that the maps,
   pins, and links came back. Also check that the app still installs and works offline. To see that the backup is
   encrypted, run `SELECT title, body FROM notes LIMIT 3;` in Neon's SQL editor: every value starts with `e1:`.

## Keeping images in R2 (optional)

Neon's free plan holds 1 GB (check the Neon dashboard), and map images take up most of a backup. With an R2 bucket (free up to 10 GB), the
images go there and Postgres keeps only the records; the server-wide cap rises from 400 MB to 8000 MB, and with it the
number of free slots, from 10 accounts to 200 (40 MB each). Records stay capped at 400 MB in Postgres for everyone
together (`RECORDS_QUOTA_MB`) and 10 MB per account (`OWNER_RECORDS_QUOTA_MB`).

1. In the Cloudflare dashboard, open **R2**, and create a bucket (e.g. `ac-notes-images`). Leave public access off:
   only the server reads it.
2. Under **R2 → Manage API tokens**, create a token with **Object Read & Write**, limited to that bucket. Note the
   access key id, the secret, and the account id (shown on the R2 overview page).
3. In Render, set `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and `R2_BUCKET`, and redeploy. The log
   line on start says `images in R2 bucket …`.

Backups made before keep their images in Postgres until they are backed up again. Once images are in R2, keep the
settings: a server without them can't read those backups. On each start the server deletes objects in the bucket that
no backup uses (left by an upload that was cut off), if they are more than an hour old.

Render's free server sleeps after about 15 minutes without requests, so the first request after that takes up to a
minute; the app says so while it waits. Vercel's preview deployments have other URLs, so the server refuses them
unless they're added to `CLIENT_ORIGIN`.

## Moving the app to Cloudflare Pages

Vercel's free Hobby plan is for non-commercial use only, which matters once there is a paid tier. Cloudflare Pages is
free and allows commercial use. The app needs nothing Vercel-specific: routes are hash routes (no rewrites), the
Content Security Policy is a `<meta>` tag in the built `index.html` (no header file), and the build id reads
`CF_PAGES_COMMIT_SHA` as well as `VERCEL_GIT_COMMIT_SHA`.

1. In the Cloudflare dashboard, open **Workers & Pages → Create → Pages → Connect to Git** and pick the repository.
2. Framework preset **None** (or Vite), build command `npm run build`, output directory `dist`, root directory `/`.
   If the project was made as a Worker instead (Workers Builds), `wrangler.jsonc` at the root serves `dist` as static
   files; its `name` must match the Worker's name, and its empty `previews` block is what `wrangler preview` (run for
   branches other than `main`) requires.
3. Under **Environment variables**, add `NODE_VERSION` = `22` (as in CI), `VITE_SYNC_URL` (the Render URL), and
   `VITE_BUG_REPORT_EMAIL` if bug reports should be emailed. Deploy, and note the URL (e.g. `https://ac-notes.pages.dev`).
4. In Render, change `CLIENT_ORIGIN` to the new URL (no trailing slash), or list both, comma-separated, while switching;
   otherwise the browser blocks the server's answers. Set `APP_URL` to the new URL so the links in emails go there
   (without it, they go to the first `CLIENT_ORIGIN`). Links in emails sent before still point at the old URL.
5. Run the smoke test above against the new URL. Data in IndexedDB belongs to an origin, so people moving over start
   empty: they restore from their online backup, or export from the old URL and import at the new one.
6. Then delete the Vercel project, and update the URL in `README.md`.

## How full is the server?

`npm run stats` (in `server/`) prints counts, and never a username, an email, or anything a user wrote: accounts,
confirmed accounts, slots used out of `FREE_SLOTS` and how many accounts wait for one, locked accounts, paid accounts,
free accounts due the "unused" email, emailed ones whose backups will be cleared, and ones with no backups due to be
deleted (see "Cleaning up free accounts" in `server/README.md`), campaigns, bytes
in Postgres, bytes in R2 (from the database; it doesn't call R2), emails sent in the last 24 hours, and the oldest last
upload among accounts with a slot. To run it against the live database, pass Neon's connection string, and the slot total
the server uses. That total is worked out from the limits, as on the server, so set `FREE_SLOTS` to what Render has
(200 with R2 and the default limits; 10 without):

```sh
cd server
DATABASE_URL='postgres://…neon.tech/…?sslmode=require' FREE_SLOTS=200 npm run stats
```
