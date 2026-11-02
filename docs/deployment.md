# Deployment

The app is static files on Vercel; the online backup server runs on Render, with its Postgres database on Neon, and
sends its emails through Brevo.
See [development.md](development.md) for the environment variables.

## Continuous integration and deployment

- **CI**: [.github/workflows/ci.yml](../.github/workflows/ci.yml) runs on every push and pull request. The `client`
  job type-checks, tests, and builds the app. The `server` job starts a Postgres 16 container and runs the server's
  type-check, tests (against that real database), and build.
- **CD**: Vercel deploys the app, and Render deploys the server, from `main` through their GitHub integrations.
  Render waits for CI to pass first (`autoDeployTrigger: checksPass` in [render.yaml](../render.yaml)).

## Deploying (one-time setup)

All four services have free plans; choose the free one at every step (for Render, `render.yaml` already says
`plan: free`).

1. **Neon (database).** Create a project at [neon.tech](https://neon.tech) in **AWS US West 2 (Oregon)**, next to the
   server. On the dashboard, choose **Connect** and copy the connection string (`postgresql://…?sslmode=require…`).
   The server creates its tables the first time it starts.
2. **Vercel (app).** Import the GitHub repository at [vercel.com](https://vercel.com). Vercel detects Vite; keep the
   root directory `/`, build command `npm run build`, and output directory `dist`. Deploy, then note the URL
   (e.g. `https://ac-notes.vercel.app`). The app works already, without its Online backup section.
3. **Brevo (email).** Sign up at [brevo.com](https://www.brevo.com) (the free plan sends 300 emails a day). Under
   **Senders, domains & dedicated IPs → Senders**, add the address the emails come from (e.g. a Gmail address made
   for the project) and confirm it from its inbox. Under **SMTP & API → API keys**, create a key. Without a domain
   of our own, some mail lands in spam; the app tells people to look there.
4. **Render (server).** At [render.com](https://render.com), choose **New → Blueprint** and pick the repository.
   Render reads `render.yaml` and asks for `DATABASE_URL` (from step 1), `CLIENT_ORIGIN` (the Vercel URL from
   step 2, no trailing slash), `BREVO_API_KEY`, and `EMAIL_FROM` (from step 3). The links in emails point at
   `CLIENT_ORIGIN` (the first one, if there are several); set `APP_URL` to change that. When the deploy finishes,
   open `https://<service>.onrender.com/api/health`; it should say `{"ok":true}`. If the server's log says
   "emails are printed here instead of sent", `BREVO_API_KEY` is missing.
5. **Connect them.** In Vercel, add the environment variable `VITE_SYNC_URL` = the Render URL, then redeploy (Vite
   reads it at build time).
6. **Smoke test.** On **Campaigns & backups**, create an account with an address you can read, and check that the
   confirmation email arrives (look in spam too) and its link works. Add the sample campaign and back it up. In
   another browser, use **Forgot your password?**, follow the emailed link, then **Show my online backups** and
   restore. Check that the maps, pins, and links came back. Also check that the app still installs and works offline.

Render's free server sleeps after about 15 minutes without requests, so the first request after that takes up to a
minute; the app says so while it waits. Vercel's preview deployments have other URLs, so the server refuses them
unless they're added to `CLIENT_ORIGIN`.

## Upgrading an existing deployment to accounts

The first deploy with accounts runs database migration 4, which deletes every backup made with a backup key (they
have no account to go to). People still have their campaigns in their browsers, and back up again after signing up.
Before merging, set up Brevo (step 3) and add `BREVO_API_KEY` and `EMAIL_FROM` under **Environment** in the Render
dashboard; changes to `render.yaml` don't add values to an existing service. `KEYS_PER_HOUR`
and `SYNC_TOKEN` are no longer read; delete them if they are set (leaving them is harmless). The default storage per
account is 20 MB; if `OWNER_QUOTA_MB` is set, check it suits about 100 users under `TOTAL_QUOTA_MB`.

(The deploy before that, from the shared-token version to backup keys, ran migration 1, which deleted the backups of
that version.)
