import { useLiveQuery } from 'dexie-react-hooks';
import { useRef, useState, type FormEvent } from 'react';
import type { CampaignBackup } from '../db/backup';
import {
  countCampaignRecords,
  createCampaign,
  deleteCampaign,
  getCampaign,
  getCampaignToOpen,
  listCampaigns,
  renameCampaign,
} from '../db/campaigns';
import type { CloudCampaign } from '../db/cloudSync';
import type { Campaign } from '../db/schema';
import { useAutosave } from '../hooks/useAutosave';
import { useOnline } from '../hooks/useOnline';
import type { StorageStatus } from '../hooks/useStorageStatus';
import { loadSyncToken, saveSyncToken, syncServerUrl } from '../lib/cloudSettings';
import { downloadFile } from '../lib/download';
import { goHome } from '../lib/routes';
import { formatBytes } from '../lib/storage';
import { SaveStatusText } from './SaveStatusText';

type Message = { kind: 'info' | 'error'; text: string };

/** Where a message is shown: under the page title, or in the Cloud backup section it is about. */
type MessagePlace = 'page' | 'cloud';

interface CampaignPageProps {
  campaign: Campaign;
  noteCount: number;
  mapCount: number;
  storage: StorageStatus;
  /** Makes another campaign the open one (or this one again, after it was replaced). */
  onSwitchCampaign: (campaignId: string) => void;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`;
}

// Backups (with the zip library) and the sample campaign are loaded only when
// they are used, which keeps the bundle the app starts with smaller. The
// service worker precaches them anyway, so they work offline.
const loadBackup = () => import('../db/backup');
const loadSeed = () => import('../db/seed');
const loadCloudSync = () => import('../db/cloudSync');

/** Errors whose messages are written for the user. (Checked by name, since the classes are loaded lazily.) */
const EXPLAINED_ERRORS = ['BackupError', 'CloudSyncError'];

function describeError(error: unknown): string {
  if (error instanceof Error && EXPLAINED_ERRORS.includes(error.name)) return error.message;
  console.error(error);
  return 'Something went wrong. Nothing was changed.';
}

/** Shown while waiting for the cloud backup server. Its free hosting sleeps when unused. */
const CONTACTING_SERVER = 'Contacting the server… If it has been asleep, waking it up can take up to a minute.';

/** "2026-10-13T18:04:00.000Z" → "Oct 13, 2026, 11:04 AM" (in the user's locale) */
function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'an unknown date';
  return date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/**
 * Campaign settings: rename, switch to or create another campaign, back up
 * and restore, check storage, and delete. Mount with `key={campaign.id}`.
 */
export function CampaignPage({ campaign, noteCount, mapCount, storage, onSwitchCampaign }: CampaignPageProps) {
  const campaigns = useLiveQuery(listCampaigns, [], []);
  const [name, setName] = useState(campaign.name);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message & { place: MessagePlace }>();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const autosave = useAutosave(async (value: string) => {
    await renameCampaign(campaign.id, value.trim());
  });
  const displayName = name.trim() || 'Untitled campaign';

  /** Runs one action at a time, showing its result or error at `place`. */
  async function run(action: () => Promise<Message | undefined>, place: MessagePlace = 'page') {
    if (busy) return;
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await action();
      setMessage(result && { ...result, place });
    } catch (error) {
      setMessage({ kind: 'error', text: describeError(error), place });
    } finally {
      setBusy(false);
      storage.refresh();
    }
  }

  /** Like run, for requests to the cloud backup server, which may need a while to wake up. */
  function runCloud(action: () => Promise<Message | undefined>) {
    void run(async () => {
      setMessage({ kind: 'info', text: CONTACTING_SERVER, place: 'cloud' });
      return action();
    }, 'cloud');
  }

  /** Switches to another campaign and shows its home page. */
  function openCampaign(other: Campaign) {
    onSwitchCampaign(other.id);
    goHome();
  }

  function createNew(event: FormEvent) {
    event.preventDefault();
    const title = newName.trim();
    if (title === '') return;
    void run(async () => {
      openCampaign(await createCampaign(title));
      return undefined;
    });
  }

  function addSample() {
    void run(async () => {
      const { createSampleCampaign } = await loadSeed();
      openCampaign(await createSampleCampaign());
      return undefined;
    });
  }

  function exportZip() {
    void run(async () => {
      await autosave.flush();
      const { backupFileName, exportCampaign } = await loadBackup();
      const bytes = await exportCampaign(campaign.id);
      const fileName = backupFileName(name.trim(), new Date());
      downloadFile(new Blob([bytes], { type: 'application/zip' }), fileName);
      return { kind: 'info', text: `Exported ${plural(noteCount, 'note')} and ${plural(mapCount, 'map')} to ${fileName}.` };
    });
  }

  function importZip(file: File) {
    void run(async () => {
      const { backupFromZip, importCampaign } = await loadBackup();
      const backup = backupFromZip(new Uint8Array(await file.arrayBuffer()));
      if (!(await confirmImport(backup))) return undefined;
      openCampaign(await importCampaign(backup));
      return undefined;
    });
  }

  function handleDelete() {
    void run(async () => {
      const confirmed = window.confirm(
        `Delete the campaign “${displayName}”?\n\n` +
          `Its ${plural(noteCount, 'note')} and ${plural(mapCount, 'map')} will be deleted too. ` +
          'This can’t be undone, so export a backup first if you might want it back.',
      );
      if (!confirmed) return undefined;
      autosave.cancel();
      await deleteCampaign(campaign.id);
      openCampaign(await getCampaignToOpen(undefined));
      return undefined;
    });
  }

  const usage = storage.usage;

  return (
    <div className="campaign-page">
      <header className="note-editor-header">
        <input
          className="title-input"
          aria-label="Campaign name"
          placeholder="Untitled campaign"
          value={name}
          onChange={(event) => {
            setName(event.target.value);
            autosave.schedule(event.target.value);
          }}
        />
<SaveStatusText status={autosave.status} />
      </header>
      <p className="muted">
        {plural(noteCount, 'note')} · {plural(mapCount, 'map')}
      </p>

      {message?.place === 'page' && <MessageText message={message} />}

      <section className="settings-section" aria-labelledby="campaigns-heading">
        <h2 id="campaigns-heading">Campaigns</h2>
        <ul className="campaign-list">
          {campaigns.map((other) => (
            <li key={other.id}>
              <span>{other.name || 'Untitled campaign'}</span>
              {other.id === campaign.id ? (
                <span className="template-tag">Open now</span>
              ) : (
                <button type="button" className="small-button" onClick={() => openCampaign(other)}>
                  Open
                </button>
              )}
            </li>
          ))}
        </ul>
        <form className="inline-form" onSubmit={createNew}>
          <input
            type="text"
            aria-label="New campaign name"
            placeholder="New campaign name"
            value={newName}
            onChange={(event) => setNewName(event.target.value)}
          />
          <button type="submit" className="small-button" disabled={busy || newName.trim() === ''}>
            Create
          </button>
        </form>
        <p>
          <button type="button" className="small-button" disabled={busy} onClick={addSample}>
            Add the sample campaign
          </button>{' '}
          <span className="field-hint">Nested maps and linked notes to try things out with.</span>
        </p>
      </section>

      <section className="settings-section" aria-labelledby="backup-heading">
        <h2 id="backup-heading">Backup</h2>
        <p>
          Export saves this campaign as a .zip file: every note, map, pin, and map image. Import restores a campaign
          from such a file. If the campaign is already here, the backup replaces it.
        </p>
        <div className="button-row">
          <button type="button" className="primary-button" disabled={busy} onClick={exportZip}>
            Export campaign
          </button>
          <button type="button" className="small-button" disabled={busy} onClick={() => fileInputRef.current?.click()}>
            Import from .zip…
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".zip,application/zip"
            hidden
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = ''; // so choosing the same file again still fires
              if (file) importZip(file);
            }}
          />
        </div>
      </section>

      <CloudBackupSection
        campaign={campaign}
        busy={busy}
        message={message?.place === 'cloud' ? message : undefined}
        run={runCloud}
        flushEdits={autosave.flush}
        onRestored={openCampaign}
      />

      <section className="settings-section" aria-labelledby="storage-heading">
        <h2 id="storage-heading">Storage</h2>
        {usage ? (
          <>
            <p>
              Using {formatBytes(usage.usage)} of the {formatBytes(usage.quota)} this browser allows.
            </p>
            <meter className="storage-meter" min={0} max={usage.quota} value={usage.usage} aria-label="Storage used" />
          </>
        ) : (
          <p className="muted">This browser doesn’t report how much storage is used.</p>
        )}
        <PersistenceText storage={storage} />
      </section>

      <section className="settings-section" aria-labelledby="delete-heading">
        <h2 id="delete-heading">Delete campaign</h2>
        <p>Deletes this campaign with all of its notes, maps, and pins. Other campaigns aren’t affected.</p>
        <button type="button" className="danger-button" disabled={busy} onClick={handleDelete}>
          Delete “{displayName}”
        </button>
      </section>
    </div>
  );
}

/** Asks before an import replaces a campaign that is already here. */
async function confirmImport(backup: CampaignBackup): Promise<boolean> {
  const existing = await getCampaign(backup.campaign.id);
  if (!existing) return true;
  const counts = await countCampaignRecords(existing.id);
  return window.confirm(
    `Replace “${existing.name || 'Untitled campaign'}” with the backup from ${formatDate(backup.exportedAt)}?\n\n` +
      `The ${plural(counts.notes, 'note')} and ${plural(counts.maps, 'map')} here will be replaced by the ` +
      `${plural(backup.notes.length, 'note')} and ${plural(backup.maps.length, 'map')} in the backup.`,
  );
}

function MessageText({ message }: { message: Message }) {
  return (
    <p className={message.kind === 'error' ? 'form-error campaign-message' : 'campaign-message'} role="status">
      {message.text}
    </p>
  );
}

interface CloudBackupSectionProps {
  /** The open campaign, which "Back up to cloud" uploads. */
  campaign: Campaign;
  busy: boolean;
  /** The result of the last cloud action, if any. */
  message: Message | undefined;
  /** Runs one action at a time (see CampaignPage), showing its result in this section. */
  run: (action: () => Promise<Message | undefined>) => void;
  /** Saves edits that are still waiting, so the backup has them. */
  flushEdits: () => Promise<void>;
  onRestored: (campaign: Campaign) => void;
}

/**
 * Backs up campaigns to the AC Notes server and restores them from it. Every
 * request is made by a button here; without a server (VITE_SYNC_URL unset) or
 * a connection, the section just says so.
 */
function CloudBackupSection({ campaign, busy, message, run, flushEdits, onRestored }: CloudBackupSectionProps) {
  const online = useOnline();
  const [token, setToken] = useState(loadSyncToken);
  /** Undefined until the user asks for the list. */
  const [cloudCampaigns, setCloudCampaigns] = useState<CloudCampaign[]>();

  if (!syncServerUrl()) {
    return (
      <section className="settings-section" aria-labelledby="cloud-heading">
        <h2 id="cloud-heading">Cloud backup</h2>
        <p className="muted">
          Cloud backup isn’t set up for this copy of the app, so everything stays in this browser. (It is turned on
          by building the app with VITE_SYNC_URL set to a backup server.)
        </p>
      </section>
    );
  }

  const disabled = busy || !online || token.trim() === '';

  function showList() {
    run(async () => {
      const { listCloudCampaigns } = await loadCloudSync();
      setCloudCampaigns(await listCloudCampaigns());
      return undefined;
    });
  }

  function backUp() {
    run(async () => {
      await flushEdits();
      const { pushCampaign } = await loadCloudSync();
      const saved = await pushCampaign(campaign.id);
      // Show the new copy in the list, if the list is open.
      setCloudCampaigns((list) => list && sortByName([...list.filter((other) => other.id !== saved.id), saved]));
      const contents = `${plural(saved.noteCount, 'note')} and ${plural(saved.mapCount, 'map')}`;
      return { kind: 'info', text: `Backed up ${contents} (${formatBytes(saved.sizeBytes)}).` };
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
      `Delete the cloud backup of “${entryName}”?\n\nOnly the copy on the server is deleted. The campaign in this ` +
        'browser (if it is here) isn’t affected.',
    );
    if (!confirmed) return;
    run(async () => {
      const { deleteCloudCampaign } = await loadCloudSync();
      await deleteCloudCampaign(entry.id);
      setCloudCampaigns((list) => list?.filter((other) => other.id !== entry.id));
      return { kind: 'info', text: `Deleted the cloud backup of “${entryName}”.` };
    });
  }

  return (
    <section className="settings-section" aria-labelledby="cloud-heading">
      <h2 id="cloud-heading">Cloud backup</h2>
      <p>
        Keeps a copy of a campaign on the AC Notes server, so you can restore it in another browser or after this
        one’s data is cleared. Nothing is sent until you press a button here. Restoring a campaign that is already
        here replaces it, after asking.
      </p>
      {!online && (
        <p className="storage-warning">You’re offline. Cloud backup works again once you’re back online.</p>
      )}
      <div className="field cloud-token">
        <label htmlFor="sync-token">Sync token</label>
        <input
          id="sync-token"
          type="password"
          autoComplete="off"
          spellCheck={false}
          placeholder="The SYNC_TOKEN from the server’s settings"
          value={token}
          onChange={(event) => {
            setToken(event.target.value);
            saveSyncToken(event.target.value);
          }}
        />
        <p className="field-hint">Kept in this browser only. It isn’t part of backups.</p>
      </div>
      <div className="button-row">
        <button type="button" className="primary-button" disabled={disabled} onClick={backUp}>
          Back up to cloud
        </button>
        <button type="button" className="small-button" disabled={disabled} onClick={showList}>
          {cloudCampaigns ? 'Refresh the list' : 'Show cloud backups'}
        </button>
      </div>
      {message && <MessageText message={message} />}
      {cloudCampaigns &&
        (cloudCampaigns.length === 0 ? (
          <p className="muted">No campaigns are backed up yet.</p>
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
  return campaigns.sort(
    (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id),
  );
}

function PersistenceText({ storage }: { storage: StorageStatus }) {
  switch (storage.persistence) {
    case undefined:
      return <p className="muted">Asking the browser for persistent storage…</p>;
    case 'persisted':
      return <p>✓ Storage is persistent: the browser won’t delete these notes to free up disk space.</p>;
    case 'unsupported':
      return <p className="muted">This browser can’t make storage persistent. Export a backup now and then.</p>;
    case 'denied':
      return (
        <p className="storage-warning">
          ⚠ The browser didn’t grant persistent storage, so it may delete these notes if the disk runs low. Export a
          backup now and then. Installing the app or bookmarking it can help the browser say yes.{' '}
          <button type="button" className="small-button" onClick={storage.askAgain}>
            Ask again
          </button>
        </p>
      );
  }
}
