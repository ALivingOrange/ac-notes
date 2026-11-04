import { useState } from 'react';
import { useClipboard } from '../../hooks/useClipboard';
import { useOnline } from '../../hooks/useOnline';
import { backupKeyEnding, formatBackupKey, normalizeBackupKey } from '../../lib/backupKey';
import { loadBackupKey, syncServerUrl } from '../../lib/cloudSettings';
import { recordError } from '../../lib/errorLog';
import { CAMPAIGN_HREF } from '../../lib/routes';
import { CopyResult } from './CopyResult';
import { CONNECTING, MessageText, type Message } from './MessageText';

const loadCloudSync = () => import('../../db/cloudSync');

/** Errors whose messages are written for the user. (Checked by name, since the class is loaded lazily.) */
function describeError(error: unknown): string {
  if (error instanceof Error && error.name === 'CloudSyncError') return error.message;
  console.error(error);
  recordError(error, 'backup key page');
  return 'Something went wrong. Nothing was changed.';
}

/**
 * Leaves this page without leaving it in the browser history, so the key in
 * its URL doesn't stay there either.
 */
function leaveTo(hash: string) {
  window.location.replace(hash);
}

/**
 * The page a "link for another computer" opens (#/backup-key/<key>): asks
 * whether to use that backup key in this browser. Nothing is sent until the
 * user presses "Use this key", which checks the key with the server.
 */
export function BackupKeyPage({ linkKey }: { linkKey: string }) {
  const online = useOnline();
  const clipboard = useClipboard();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>();

  const normalized = normalizeBackupKey(linkKey);
  const key = normalized === undefined ? undefined : formatBackupKey(normalized);
  const currentKey = loadBackupKey();

  async function acceptKey() {
    if (key === undefined || busy) return;
    setBusy(true);
    setMessage(CONNECTING);
    try {
      const { enterBackupKey } = await loadCloudSync();
      await enterBackupKey(key);
      leaveTo(CAMPAIGN_HREF);
    } catch (error) {
      setMessage({ kind: 'error', text: describeError(error) });
      setBusy(false);
    }
  }

  if (!syncServerUrl()) {
    return <FinishedPage>
        Online backup isn’t available in this copy of the app. Sorry. If you want to move a campaign to one that
        works, you should be able to use a zip backup.
      </FinishedPage>;
  }
  if (key === undefined) {
    return <FinishedPage>This link doesn’t contain a valid backup key. Check that it’s correct.</FinishedPage>;
  }
  if (key === currentKey) {
    return <FinishedPage>This browser already uses this backup key.</FinishedPage>;
  }

  return (
    <div className="campaign-page">
      <h1>Online backup key</h1>
      <p>
        <code className="backup-key">{key}</code>
      </p>
      <p>
        Use this backup key in this browser? You’ll be able to back up to it and restore the campaigns backed up with
        it.
      </p>
      <p className="field-hint">
        Only this key can open these backups, and anyone with it can see and change them, so keep it and this link
        private.
      </p>
      {currentKey && (
        <div className="backup-key-notice">
          <p>
            This browser already uses another backup key (ending in {backupKeyEnding(currentKey)}). Copy it first if
            you still need it, or you won’t see its backups here.
          </p>
          <div className="button-row">
            <button
              type="button"
              className="small-button"
              onClick={() => void clipboard.copy(currentKey, 'the current key')}
            >
              Copy current key
            </button>
          </div>
          <CopyResult copied={clipboard.copied} fallback={clipboard.fallback} />
        </div>
      )}
      {!online && <p className="storage-warning">You’re offline. Connect to backup or restore.</p>}
      <div className="button-row">
        <button type="button" className="primary-button" disabled={busy || !online} onClick={() => void acceptKey()}>
          Use this key
        </button>
        <button type="button" className="small-button" disabled={busy} onClick={() => leaveTo('#/')}>
          Cancel
        </button>
      </div>
      {message && <MessageText message={message} />}
    </div>
  );
}

/** The page when there is nothing to decide: says why, with a way on. */
function FinishedPage({ children }: { children: string }) {
  return (
    <div className="campaign-page">
      <h1>Online backup key</h1>
      <p>{children}</p>
      <div className="button-row">
        <button type="button" className="primary-button" onClick={() => leaveTo(CAMPAIGN_HREF)}>
          Go to Campaigns &amp; backups
        </button>
      </div>
    </div>
  );
}
