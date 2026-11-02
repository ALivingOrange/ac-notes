# Deployment

The app is static files on Vercel; the online backup server runs on Render, with its Postgres database on Neon.
See [development.md](development.md) for the environment variables.

## Continuous integration and deployment

- **CI**: [.github/workflows/ci.yml](../.github/workflows/ci.yml) runs on every push and pull request. The `client`
  job type-checks, tests, and builds the app. The `server` job starts a Postgres 16 container and runs the server's
  type-check, tests (against that real database), and build.
- **CD**: Vercel deploys the app, and Render deploys the server, from `main` through their GitHub integrations.
  Render waits for CI to pass first (`autoDeployTrigger: checksPass` in [render.yaml](../render.yaml)).

## Deploying (one-time setup)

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

## Upgrading from the shared-token version

The first deploy with backup keys runs database migration 1, which deletes the backups stored by the earlier version
(they had no owners). Back up again from the app afterwards. The server no longer reads `SYNC_TOKEN`; you can delete
it from the Render dashboard (leaving it is harmless).
