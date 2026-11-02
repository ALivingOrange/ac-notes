import { useState, type FormEvent } from 'react';
import type { BackupAccount, CloudCampaign } from '../../db/cloudSync';
import type { Campaign } from '../../db/schema';
import { useClipboard } from '../../hooks/useClipboard';
import { useOnline } from '../../hooks/useOnline';
import { backupKeyEnding, backupKeyLink } from '../../lib/backupKey';
import {
  lastBackupTime,
  loadBackupKey,
  loadBackupKeySaved,
  saveBackupKey,
  saveBackupKeySaved,
  syncServerUrl,
} from '../../lib/cloudSettings';
import { compareNames } from '../../lib/compare';
import { formatDate, plural } from '../../lib/format';
import { formatBytes } from '../../lib/storage';
import { confirmImport } from './confirmImport';
import { CopyResult } from './CopyResult';
import { MessageText, type Message } from './MessageText';

// Loaded when a button is pressed, like the backup code on the Campaigns page.
const loadCloudSync = () => import('../../db/cloudSync');

interface OnlineBackupSectionProps {
  /** The open campaign, which the main button backs up. */
  campaign: Campaign;
  busy: boolean;
  /** The result of the last online backup action, if any. */
  message: Message | undefined;
  /** Runs one action at a time (see CampaignPage), showing its result in this section. */
  run: (action: () => Promise<Message | undefined>) => void;
  /** Saves edits that are still waiting, so the backup has them. */
  flushEdits: () => Promise<void>;
  onRestored: (campaign: Campaign) => void;
}

/** "7KQ2-M9XD-…-MNPQ" → "••••-••••-…-MNPQ": only the last group shows. */
function maskBackupKey(key: string): string {
  const ending = backupKeyEnding(key);
  return key.slice(0, -ending.length).replace(/[^-]/g, '•') + ending;
}

/**
 * Backs up campaigns online and restores them. Every request is made by a
 * button here. The first backup makes a backup key, which the user is asked
 * to save: it is what gets the backups back on another computer. Hidden in
 * builds without a backup server (VITE_SYNC_URL unset).
 */
export function OnlineBackupSection(props: OnlineBackupSectionProps) {
  const { campaign, busy, message, run, flushEdits, onRestored } = props;
  const online = useOnline();
  const clipboard = useClipboard();
  const [key, setKey] = useState(loadBackupKey);
  const [keySaved, setKeySaved] = useState(loadBackupKeySaved);
  /** True right after the first backup made the key. */
  const [keyIsNew, setKeyIsNew] = useState(false);
  const [keyShown, setKeyShown] = useState(false);
  const [enteringKey, setEnteringKey] = useState(false);
  const [keyInput, setKeyInput] = useState('');
  /** Undefined until the user asks for the list. */
  const [cloudCampaigns, setCloudCampaigns] = useState<CloudCampaign[]>();
  /** The key's usage, fetched with the list. */
  const [account, setAccount] = useState<BackupAccount>();

  if (!syncServerUrl()) return null;

  const disabled = busy || !online;
  const campaignName = campaign.name || 'Untitled campaign';
  const lastBackup = lastBackupTime(campaign.id);

  /** Shows a different key (or none): what was fetched with the old one doesn't apply any more. */
  function changeKey(newKey: string | undefined) {
    setKey(newKey);
    setKeySaved(loadBackupKeySaved());
    setKeyIsNew(false);
    setKeyShown(false);
    setEnteringKey(false);
    setKeyInput('');
    setCloudCampaigns(undefined);
    setAccount(undefined);
  }

  function backUp() {
    run(async () => {
      await flushEdits();
      const { getBackupAccount, pushCampaign } = await loadCloudSync();
      // The first backup makes a key, which is kept even if the upload then fails.
      const { campaign: saved, newKey } = await pushCampaign(campaign.id).finally(() => {
        const stored = loadBackupKey();
        if (stored !== key) changeKey(stored);
      });
      if (newKey !== undefined) setKeyIsNew(true);
      // Show the new copy in the list, and the new usage, if they are open.
      setCloudCampaigns((list) => list && sortByName([...list.filter((other) => other.id !== saved.id), saved]));
      if (account) setAccount(await getBackupAccount());
      const contents = `${plural(saved.noteCount, 'note')} and ${plural(saved.mapCount, 'map')}`;
      return { kind: 'info', text: `Backed up ${contents} online (${formatBytes(saved.sizeBytes)}).` };
    });
  }

  function showList() {
    run(async () => {
      const { getBackupAccount, listCloudCampaigns } = await loadCloudSync();
      const [list, usage] = await Promise.all([listCloudCampaigns(), getBackupAccount()]);
      setCloudCampaigns(list);
      setAccount(usage);
      return undefined;
    });
  }

  function restore(entry: CloudCampaign) {
    run(async () => {
      const { pullCampaign } = await loadCloudSync();
      const restored = await pullCampaign(entry.id, confirmImport);
      if (restored) onRestored(restored);
      return undefined;
    });
  }

  function deleteFromCloud(entry: CloudCampaign) {
    const entryName = entry.name || 'Untitled campaign';
    const confirmed = window.confirm(
      `Delete the online backup of “${entryName}”?\n\nOnly the online copy is deleted. The campaign in this ` +
        'browser (if it is here) isn’t affected.',
    );
    if (!confirmed) return;
    run(async () => {
      const { deleteCloudCampaign, getBackupAccount } = await loadCloudSync();
      await deleteCloudCampaign(entry.id);
      setCloudCampaigns((list) => list?.filter((other) => other.id !== entry.id));
      if (account) setAccount(await getBackupAccount());
      return { kind: 'info', text: `Deleted the online backup of “${entryName}”.` };
    });
  }

  function submitKey(event: FormEvent) {
    event.preventDefault();
    run(async () => {
      const { enterBackupKey } = await loadCloudSync();
      const usage = await enterBackupKey(keyInput);
      changeKey(loadBackupKey());
      setAccount(usage);
      return {
        kind: 'info',
        text: `Now using that backup key (${plural(usage.campaignCount, 'campaign')} backed up with it).`,
      };
    });
  }

  function forgetKey() {
    const confirmed = window.confirm(
      'Forget the backup key in this browser?\n\nYour online backups stay online, but you’ll need the key to see ' +
        'them here again. The next backup from this browser makes a new key.',
    );
    if (!confirmed) return;
    saveBackupKey(undefined);
    changeKey(undefined);
  }

  function deleteEverything() {
    const confirmed = window.confirm(
      'Delete all of your online backups, and this backup key?\n\nEvery campaign backed up online with this key ' +
        'is deleted, and the key stops working on every computer. Campaigns in this browser aren’t affected.',
    );
    if (!confirmed) return;
    run(async () => {
      const { deleteBackupAccount } = await loadCloudSync();
      await deleteBackupAccount();
      changeKey(undefined);
      return { kind: 'info', text: 'Deleted your online backups and the backup key.' };
    });
  }

  function confirmKeySaved() {
    saveBackupKeySaved(true);
    setKeySaved(true);
    setKeyIsNew(false);
  }

  const copyButtons = key && (
    <>
      <button type="button" className="small-button" onClick={() => void clipboard.copy(key, 'the key')}>
        Copy key
      </button>
      <button
        type="button"
        className="small-button"
        onClick={() => void clipboard.copy(backupKeyLink(key), 'the link for another computer')}
      >
        Copy link for another computer
      </button>
    </>
  );

  const keyForm = (
    <form className="inline-form backup-key-form" onSubmit={submitKey}>
      <input
        type="text"
        aria-label="Backup key"
        placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
        autoComplete="off"
        spellCheck={false}
        autoFocus
        value={keyInput}
        onChange={(event) => setKeyInput(event.target.value)}
      />
      <button type="submit" className="small-button" disabled={disabled || keyInput.trim() === ''}>
        Use key
      </button>
      <button type="button" className="small-button" onClick={() => setEnteringKey(false)}>
        Cancel
      </button>
    </form>
  );

  return (
    <section className="settings-section" aria-labelledby="online-backup-heading">
      <h2 id="online-backup-heading">Online backup</h2>
      <p>
        Whoa wao we have cloud sync. The web server won’t even look at your data unless you press buttons here.
      </p>
      <details className="server-sees">
        <summary>What the server can see</summary>
        <p>
          Backups are locked with your backup key in this browser before they’re sent. The server can’t read campaign
          names, note titles, aliases, text, or fields, map titles, pin labels or web links, or images.
        </p>
        <p>It can see:</p>
        <ul>
          <li>how many notes, maps, pins, and images there are, and how big they are</li>
          <li>when each was made and last changed</li>
          <li>each note’s template and which fields it has (not what’s in them)</li>
          <li>where pins are on a map and which note or map they point to (not its name)</li>
          <li>which notes are favorites, recently opened, or the session being played</li>
          <li>what kind of file each image is (like PNG or JPEG)</li>
        </ul>
      </details>
      {!online && (
        <p className="storage-warning">You’re offline. Connect to backup or restore.</p>
      )}

      <div className="button-row">
        <button type="button" className="primary-button" disabled={disabled} onClick={backUp}>
          Back up “{campaignName}” online
        </button>
      </div>
      <p className="field-hint">
        {lastBackup ? `Last backed up ${formatDate(lastBackup)}` : 'Not backed up online yet'}
      </p>
      {message && <MessageText message={message} />}

      {key && !keySaved ? (
        <div className="backup-key-notice" role="status">
          <p>
            <strong>{keyIsNew && 'Backed up. '}Save your backup key:</strong> you need it to get your campaigns back on
            another computer or after clearing this browser. Only this key can open your online backups. Nobody else
            can read them, including whoever runs the server, so a lost key can’t be recovered.
          </p>
          <p>
            <code className="backup-key">{key}</code>
          </p>
          <div className="button-row">
            {copyButtons}
            <button type="button" className="primary-button" onClick={confirmKeySaved}>
              I’ve saved it
            </button>
          </div>
          <CopyResult copied={clipboard.copied} fallback={clipboard.fallback} />
        </div>
      ) : key ? (
        <div className="backup-key-panel">
          <h3>Backup key</h3>
          <p>
            <code className="backup-key">{keyShown ? key : maskBackupKey(key)}</code>{' '}
            <button type="button" className="link-button" onClick={() => setKeyShown(!keyShown)}>
              {keyShown ? 'Hide' : 'Show'}
            </button>
          </p>
          <div className="button-row">{copyButtons}</div>
          <CopyResult copied={clipboard.copied} fallback={clipboard.fallback} />
          {account && (
            <p>
              Using {formatBytes(account.usedBytes)} of {formatBytes(account.quotaBytes)}.
            </p>
          )}
          <p className="field-hint">
            Anyone with this key can see and change your online backups. Without it, nobody can read them, including
            whoever runs the server, so a lost key can’t be recovered.
          </p>
          {enteringKey ? (
            <>
              <p className="field-hint">
                This browser will stop using the key ending in {backupKeyEnding(key)}. Copy it first if you still
                need it.
              </p>
              {keyForm}
            </>
          ) : (
            <p className="button-row">
              <button type="button" className="link-button" onClick={() => setEnteringKey(true)}>
                Use a different key…
              </button>
              <span className="muted">·</span>
              <button type="button" className="link-button" onClick={forgetKey}>
                Forget this key…
              </button>
              <span className="muted">·</span>
              <button type="button" className="link-button danger-link" disabled={disabled} onClick={deleteEverything}>
                Delete all my online backups…
              </button>
            </p>
          )}
        </div>
      ) : enteringKey ? (
        keyForm
      ) : (
        <p>
          <button type="button" className="link-button" onClick={() => setEnteringKey(true)}>
            Backed up on another computer? Use its backup key
          </button>
        </p>
      )}

      {key && (
        <div className="button-row">
          <button type="button" className="small-button" disabled={disabled} onClick={showList}>
            {cloudCampaigns ? 'Refresh the list' : 'Show my online backups'}
          </button>
        </div>
      )}
      {cloudCampaigns &&
        (cloudCampaigns.length === 0 ? (
          <p className="muted">No campaigns are backed up online with this key yet.</p>
        ) : (
          <ul className="campaign-list cloud-list">
            {cloudCampaigns.map((entry) => (
              <li key={entry.id}>
                <span>
                  {entry.name || 'Untitled campaign'}
                  {entry.id === campaign.id && (
                    <>
                      {' '}
                      <span className="template-tag">Open now</span>
                    </>
                  )}
                  <span className="field-hint cloud-details">
                    {[
                      plural(entry.noteCount, 'note'),
                      plural(entry.mapCount, 'map'),
                      formatBytes(entry.sizeBytes),
                      `backed up ${formatDate(entry.updatedAt)}`,
                    ].join(' · ')}
                  </span>
                </span>
                <span className="button-row">
                  <button type="button" className="small-button" disabled={disabled} onClick={() => restore(entry)}>
                    Restore
                  </button>
                  <button
                    type="button"
                    className="small-button"
                    disabled={disabled}
                    onClick={() => deleteFromCloud(entry)}
                  >
                    Delete backup
                  </button>
                </span>
              </li>
            ))}
          </ul>
        ))}
    </section>
  );
}

function sortByName(campaigns: CloudCampaign[]): CloudCampaign[] {
  return campaigns.sort((a, b) => compareNames(a.name, b.name) || a.id.localeCompare(b.id));
}
