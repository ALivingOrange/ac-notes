import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createCampaign, deleteCampaign, getCampaignToOpen, listCampaigns, renameCampaign } from '../../db/campaigns';
import type { Campaign } from '../../db/schema';
import { useAutosave } from '../../hooks/useAutosave';
import type { StorageStatus } from '../../hooks/useStorageStatus';
import { saveExportTime } from '../../lib/cloudSettings';
import { downloadFile } from '../../lib/download';
import { recordError } from '../../lib/errorLog';
import { plural } from '../../lib/format';
import type { VaultImportResult } from '../../lib/folderImport';
import { goHome, type CampaignSection } from '../../lib/routes';
import { formatBytes } from '../../lib/storage';
import { useConfirm } from '../common/ConfirmDialog';
import { SaveStatusText } from '../common/SaveStatusText';
import { confirmImport } from './confirmImport';
import { CONNECTING, MessageText, type Message } from './MessageText';
import { ONLINE_BACKUP_SECTION_ID, OnlineBackupSection } from './OnlineBackupSection';
import { VaultImportDialog, type PendingVault } from './VaultImportDialog';

/** Where a message is shown: under the page title, or in the Online backup section it is about. */
type MessagePlace = 'page' | 'cloud';

interface CampaignPageProps {
  campaign: Campaign;
  noteCount: number;
  mapCount: number;
  storage: StorageStatus;
  /** The section the link named, scrolled to when the page opens. */
  section?: CampaignSection;
  /** Makes another campaign the open one (or this one again, after it was replaced). */
  onSwitchCampaign: (campaignId: string) => void;
}

// Backups (with the zip library) and the sample campaign are loaded only when
// they are used, which keeps the bundle the app starts with smaller. The
// service worker precaches them anyway, so they work offline.
const loadBackup = () => import('../../db/backup');
const loadMarkdownExport = () => import('../../db/markdownExport');
const loadSeed = () => import('../../sample/seed');
const loadFolderImport = () => import('../../lib/folderImport');

/** Errors whose messages are written for the user. (Checked by name, since the classes are loaded lazily.) */
const EXPLAINED_ERRORS = ['BackupError', 'CloudSyncError', 'SaveError'];

function describeError(error: unknown): string {
  if (error instanceof Error && EXPLAINED_ERRORS.includes(error.name)) return error.message;
  console.error(error);
  recordError(error, 'campaign page');
  return 'Oops, something went wrong. Nothing was changed.';
}

/**
 * Campaign settings: rename, switch to or create another campaign, back up
 * and restore, check storage, and delete. Mount with `key={campaign.id}`.
 */
export function CampaignPage({ campaign, noteCount, mapCount, storage, section, onSwitchCampaign }: CampaignPageProps) {
  const campaigns = useLiveQuery(listCampaigns, [], []);
  const [name, setName] = useState(campaign.name);
  const [newName, setNewName] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message & { place: MessagePlace }>();
  const [pendingVault, setPendingVault] = useState<PendingVault | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const confirm = useConfirm();

  // React has no prop for choosing a folder, so the attribute is set directly.
  useEffect(() => folderInputRef.current?.setAttribute('webkitdirectory', ''), []);

  // The page opens again for each link (App keys it by the URL), so this runs once per link.
  useEffect(() => {
    if (section === 'onlineBackup')
      document.getElementById(ONLINE_BACKUP_SECTION_ID)?.scrollIntoView({ block: 'start' });
  }, [section]);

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

  /** Like run, for requests to the online backup server, which may need a while to wake up. */
  function runCloud(action: () => Promise<Message | undefined>) {
    void run(async () => {
      setMessage({ ...CONNECTING, place: 'cloud' });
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
      const now = new Date();
      const fileName = backupFileName(name.trim(), now);
      downloadFile(new Blob([bytes], { type: 'application/zip' }), fileName);
      saveExportTime(campaign.id, now.toISOString());
      return {
        kind: 'info',
        text: `Exported ${plural(noteCount, 'note')} and ${plural(mapCount, 'map')} to ${fileName}.`,
      };
    });
  }

  function exportMarkdown() {
    void run(async () => {
      await autosave.flush();
      const { exportCampaignMarkdown, markdownFileName } = await loadMarkdownExport();
      const bytes = await exportCampaignMarkdown(campaign.id);
      const fileName = markdownFileName(name.trim());
      downloadFile(new Blob([bytes], { type: 'application/zip' }), fileName);
      return { kind: 'info', text: `Exported ${plural(noteCount, 'note')} as Markdown to ${fileName}.` };
    });
  }

  function importZip(file: File) {
    void run(async () => {
      const { backupFromZip, importCampaign } = await loadBackup();
      const backup = backupFromZip(new Uint8Array(await file.arrayBuffer()));
      if (!(await confirmImport(backup, confirm))) return undefined;
      openCampaign(await importCampaign(backup));
      return undefined;
    });
  }

  function importFolder(files: File[]) {
    void run(async () => {
      const { importVault, readVaultFolder } = await loadFolderImport();
      const vault = await readVaultFolder(files);
      const campaignName = vault.name || 'Imported folder';
      const { images } = vault;
      const detected = importVault(vault.files, { campaignName, images });
      if (detected.backup.notes.length === 0) {
        return {
          kind: 'error',
          text: 'That folder has no Markdown or text notes, so nothing was imported.',
        };
      }
      // The dialog shows the notes by template, then the maps, and imports when the user confirms.
      setPendingVault({
        detected,
        preview: ({ templates, maps }) => importVault(vault.files, { campaignName, images, templates, maps }),
      });
      return undefined;
    });
  }

  function importVaultResult(result: VaultImportResult) {
    setPendingVault(null);
    void run(async () => {
      const { importCampaign } = await loadBackup();
      openCampaign(await importCampaign(result.backup));
      return undefined;
    });
  }

  function handleDelete() {
    void run(async () => {
      const confirmed = await confirm({
        title: `Delete the campaign “${displayName}”?`,
        message:
          `Its ${plural(noteCount, 'note')} and ${plural(mapCount, 'map')} will be deleted too. ` +
          'THIS CANNOT BE UNDONE.',
        confirmLabel: 'Delete campaign',
        danger: true,
      });
      if (!confirmed) return undefined;
      await autosave.cancel();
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

      <OnlineBackupSection
        campaign={campaign}
        busy={busy}
        message={message?.place === 'cloud' ? message : undefined}
        run={runCloud}
        flushEdits={autosave.flush}
        onRestored={openCampaign}
      />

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

      <section className="settings-section" aria-labelledby="folder-import-heading">
        <h2 id="folder-import-heading">Markdown files</h2>
        <p>
          Makes a new campaign from a folder of notes: Markdown or plain text files, from any notes app (Obsidian,
          Logseq, a Notion export…) or just a folder. Each note is given a template by fixed rules, and you can adjust
          them before anything is made. Links between notes, #tags, and fields written as “Key: value” are kept. Images
          in a Maps folder or linked from a location note become maps. If an import comes out wrong, it may be a format
          that isn’t supported yet, so please let the dev know.
        </p>
        <div className="button-row">
          <button
            type="button"
            className="small-button"
            disabled={busy}
            onClick={() => folderInputRef.current?.click()}
          >
            Import folder…
          </button>
          <button type="button" className="small-button" disabled={busy} onClick={exportMarkdown}>
            Export as Markdown…
          </button>
        </div>
        <p className="muted">
          Markdown export keeps notes, fields, tags, links, and images, and the maps as picture files. Pins, favorites,
          and recent notes don’t fit in Markdown, so “Export campaign” stays the full backup.
        </p>
        <input
          ref={folderInputRef}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            const files = [...(event.target.files ?? [])];
            event.target.value = ''; // so choosing the same folder again still fires
            if (files.length > 0) importFolder(files);
          }}
        />
        <VaultImportDialog vault={pendingVault} onImport={importVaultResult} onClose={() => setPendingVault(null)} />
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
          <p className="muted">This browser won’t say how much storage is used.</p>
        )}
        <PersistenceText storage={storage} />
      </section>

      <section className="settings-section" aria-labelledby="delete-heading">
        <h2 id="delete-heading">Delete campaign</h2>
        <p>Deletes this campaign with all of its notes and maps. Your other campaigns are safe.</p>
        <button type="button" className="danger-button" disabled={busy} onClick={handleDelete}>
          Delete “{displayName}”
        </button>
      </section>
    </div>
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
          ⚠ The browser didn’t grant persistent storage, so it may delete these notes if the disk runs low. Export
          backups please! Installing as an app or bookmarking it may cause the browser to say yes.{' '}
          <button type="button" className="small-button" onClick={storage.askAgain}>
            Ask again
          </button>
        </p>
      );
  }
}
