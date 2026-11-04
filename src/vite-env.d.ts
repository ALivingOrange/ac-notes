// Settings read from the environment when the app is built (see .env.example).
// Adds to the ImportMetaEnv type from vite/client.
interface ImportMetaEnv {
  /** Base URL of the cloud backup server, e.g. "https://ac-notes-sync.onrender.com". Unset: no cloud backup. */
  readonly VITE_SYNC_URL?: string;
  /** Where bug reports are emailed. Visible to everyone using the app. Unset: reports can only be copied. */
  readonly VITE_BUG_REPORT_EMAIL?: string;
  /** Which build this is. Not read from the environment: vite.config.ts sets it from the commit. */
  readonly VITE_BUILD_ID?: string;
}
