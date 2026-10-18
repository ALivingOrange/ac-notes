// Settings read from the environment when the app is built (see .env.example).
// Adds to the ImportMetaEnv type from vite/client.
interface ImportMetaEnv {
  /** Base URL of the cloud backup server, e.g. "https://ac-notes-sync.onrender.com". Unset: no cloud backup. */
  readonly VITE_SYNC_URL?: string;
}
