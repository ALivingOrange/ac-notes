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
import type { Campaign } from '../db/schema';
import { useAutosave } from '../hooks/useAutosave';
import type { StorageStatus } from '../hooks/useStorageStatus';
import { downloadFile } from '../lib/download';
import { goHome } from '../lib/routes';
import { formatBytes } from '../lib/storage';
import { SaveStatusText } from './SaveStatusText';

type Message = { kind: 'info' | 'error'; text: string };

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

function describeError(error: unknown): string {
  // A BackupError explains itself. (Checked by name, since the class is loaded lazily.)
  if (error instanceof Error && error.name === 'BackupError') return error.message;
  console.error(error);
  return 'Something went wrong. Nothing was changed.';
}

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
  const [message, setMessage] = useState<Message>();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const autosave = useAutosave(async (value: string) => {
    await renameCampaign(campaign.id, value.trim());
  });
  const displayName = name.trim() || 'Untitled campaign';

  /** Runs one action at a time, showing its result or error. */
  async function run(action: () => Promise<Message | undefined>) {
    if (busy) return;
    setBusy(true);
    setMessage(undefined);
    try {
      setMessage(await action());
    } catch (error) {
      setMessage({ kind: 'error', text: describeError(error) });
    } finally {
      setBusy(false);
      storage.refresh();
    }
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

      {message && (
        <p className={message.kind === 'error' ? 'form-error campaign-message' : 'campaign-message'} role="status">
          {message.text}
        </p>
      )}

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
