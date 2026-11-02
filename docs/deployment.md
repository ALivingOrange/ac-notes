# Deployment

The app is static files on Vercel; the online backup server runs on Render, with its Postgres database on Neon, and
sends its emails through a Google Apps Script in a Gmail account.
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
   `CLIENT_ORIGIN` (the first one, if there are several); set `APP_URL` to change that. When the deploy finishes,
   open `https://<service>.onrender.com/api/health`; it should say `{"ok":true}`. If the server's log says
   "emails are printed here instead of sent", `EMAIL_RELAY_URL` is missing; if it says "The email relay answered
   200: wrong secret", the two secrets differ.
5. **Connect them.** In Vercel, add the environment variable `VITE_SYNC_URL` = the Render URL, then redeploy (Vite
   reads it at build time).
6. **Smoke test.** On **Campaigns & backups**, create an account with an address you can read, and check that the
   confirmation email arrives (look in spam too) and its link works. Add the sample campaign and back it up. In
   another browser, use **Forgot your password?**, follow the emailed link, then **Show my online backups** and
   restore. Check that the maps, pins, and links came back. Also check that the app still installs and works offline.

Render's free server sleeps after about 15 minutes without requests, so the first request after that takes up to a
minute; the app says so while it waits. Vercel's preview deployments have other URLs, so the server refuses them
unless they're added to `CLIENT_ORIGIN`.

To add a setting to the server after the first deploy, use **Environment** in the Render dashboard: changes to
`render.yaml` don't add values to an existing service.
