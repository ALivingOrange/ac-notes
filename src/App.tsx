import { useEffect, useMemo, useState } from 'react';
import { BackupKeyPage } from './components/BackupKeyPage';
import { CampaignPage } from './components/CampaignPage';
import { ActionErrorText } from './components/ActionErrorText';
import { CommandPalette } from './components/CommandPalette';
import { MapPage } from './components/MapPage';
import { NewMapDialog, type NewMapRequest } from './components/NewMapDialog';
import { NotePage } from './components/NotePage';
import { PanelRail } from './components/PanelToggle';
import { Sidebar } from './components/Sidebar';
import { TemplatePicker } from './components/TemplatePicker';
import { setActiveSession } from './db/campaigns';
import { createMap } from './db/maps';
import { createNote } from './db/notes';
import type { Campaign, CampaignMap, Note, TemplateType } from './db/schema';
import { useActionError } from './hooks/useActionError';
import { useCampaign, useLiveCampaign, useMaps, useNoteLookup } from './hooks/useCampaignData';
import { usePanelOpen } from './hooks/usePreference';
import { useRoute } from './hooks/useRoute';
import { useStorageStatus, type StorageStatus } from './hooks/useStorageStatus';
import { activeSession } from './lib/automation';
import { makeTitleLookup } from './lib/noteSummary';
import { loadPreference, savePreference } from './lib/preferences';
import { CAMPAIGN_HREF, openMap, openNote } from './lib/routes';

/**
 * Ctrl+N (Cmd+N on a Mac). Browser tabs usually keep Ctrl+N for "new window",
 * but an installed app gets it. Alt+N works everywhere as a fallback.
 */
function isNewNoteShortcut(event: KeyboardEvent): boolean {
  if (event.code !== 'KeyN' || event.shiftKey) return false;
  const ctrlOrCmd = event.ctrlKey || event.metaKey;
  return (ctrlOrCmd && !event.altKey) || (event.altKey && !ctrlOrCmd);
}

/** Ctrl+K (Cmd+K on a Mac) opens the command palette. */
function isSearchShortcut(event: KeyboardEvent): boolean {
  return event.code === 'KeyK' && (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey;
}

/** An open new-map dialog, and what to do with the map once it's created (default: open it). */
interface MapDialogState extends NewMapRequest {
  onCreated?: (map: CampaignMap) => void;
}

// Stand-ins while the notes load, kept stable so memoized children don't recompute.
const NO_NOTES: Note[] = [];
const NO_NOTES_BY_ID = new Map<string, Note>();

/** Preference key for the campaign that was open last. */
const OPEN_CAMPAIGN_KEY = 'campaignId';

export default function App() {
  const [preferredId, setPreferredId] = useState(() => loadPreference(OPEN_CAMPAIGN_KEY));
  const { campaign, error } = useCampaign(preferredId);
  const storage = useStorageStatus();

  // Reopen the same campaign next time.
  const openId = campaign?.id;
  useEffect(() => {
    if (openId) savePreference(OPEN_CAMPAIGN_KEY, openId);
  }, [openId]);

  if (error) {
    return (
      <div className="page-message">
        <h1>Couldn’t open your notes</h1>
        <p>The browser’s database isn’t available: {error.message}</p>
      </div>
    );
  }
  if (!campaign) return <p className="page-message">Loading…</p>;
  return <CampaignView key={campaign.id} campaign={campaign} storage={storage} onSwitchCampaign={setPreferredId} />;
}

interface CampaignViewProps {
  campaign: Campaign;
  storage: StorageStatus;
  onSwitchCampaign: (campaignId: string) => void;
}

/** Everything for one campaign. Mount with `key={campaign.id}`. */
function CampaignView({ campaign: initialCampaign, storage, onSwitchCampaign }: CampaignViewProps) {
  const route = useRoute();
  const campaign = useLiveCampaign(initialCampaign);
  const maps = useMaps(campaign.id);
  const lookup = useNoteLookup(campaign.id, maps);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [mapDialog, setMapDialog] = useState<MapDialogState | null>(null);
  const [sidebarOpen, setSidebarOpen] = usePanelOpen('sidebarPanel', true);
  const action = useActionError();

  const notesById = lookup?.notesById;
  const titleOf = useMemo(
    () => makeTitleLookup(notesById ?? NO_NOTES_BY_ID, new Map(maps.map((map) => [map.id, map]))),
    [notesById, maps],
  );
  const session = activeSession(campaign, notesById ?? NO_NOTES_BY_ID);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (isNewNoteShortcut(event)) {
        event.preventDefault();
        setPaletteOpen(false);
        setPickerOpen(true);
      } else if (isSearchShortcut(event)) {
        event.preventDefault();
        setPickerOpen(false);
        setPaletteOpen(true);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  async function createBlankNote(title: string) {
    const note = await createNote({ campaignId: campaign.id, title, template: 'blank' });
    openNote(note.id);
  }

  async function createMapFromDialog(title: string, image: File) {
    const map = await createMap({ campaignId: campaign.id, title, image });
    const onCreated = mapDialog?.onCreated;
    setMapDialog(null);
    if (onCreated) onCreated(map);
    else openMap(map.id);
  }

  async function createFromTemplate(template: TemplateType) {
    setPickerOpen(false);
    const note = await createNote({ campaignId: campaign.id, title: '', template });
    openNote(note.id);
  }

  return (
    <div className="app-layout">
      {sidebarOpen ? (
        <Sidebar
          campaignName={campaign.name}
          notes={lookup?.notes ?? NO_NOTES}
          notesById={notesById ?? NO_NOTES_BY_ID}
          favoriteNoteIds={campaign.favoriteNoteIds}
          recentNoteIds={campaign.recentNoteIds}
          maps={maps}
          activeSession={session}
          storage={storage}
          activeNoteId={route.page === 'note' ? route.noteId : undefined}
          activeMapId={route.page === 'map' ? route.mapId : undefined}
          onNewNote={() => setPickerOpen(true)}
          onNewMap={() => setMapDialog({})}
          onSearch={() => setPaletteOpen(true)}
          onEndSession={() => action.run(() => setActiveSession(campaign.id, undefined))}
          onHide={() => setSidebarOpen(false)}
        />
      ) : (
        <PanelRail side="left" label="Sidebar" onShow={() => setSidebarOpen(true)} />
      )}
      <main className="main-pane">
        <ActionErrorText error={action.error} className="page-error" />
        {!lookup ? (
          <p className="page-message">Loading…</p>
        ) : route.page === 'note' ? (
          <NotePage
            key={route.noteId}
            noteId={route.noteId}
            campaignId={campaign.id}
            onSwitchCampaign={onSwitchCampaign}
            lookup={lookup}
            maps={maps}
            favoriteNoteIds={campaign.favoriteNoteIds}
            activeSessionId={session?.id}
          />
        ) : route.page === 'map' ? (
          <MapPage
            key={route.mapId}
            mapId={route.mapId}
            campaignId={campaign.id}
            onSwitchCampaign={onSwitchCampaign}
            lookup={lookup}
            maps={maps}
            onNewMap={(initialTitle, onCreated) => setMapDialog({ initialTitle, onCreated })}
          />
        ) : route.page === 'backupKey' ? (
          <BackupKeyPage key={route.key} linkKey={route.key} />
        ) : route.page === 'campaign' ? (
          <CampaignPage
            campaign={campaign}
            noteCount={lookup.notes.length}
            mapCount={maps.length}
            storage={storage}
            onSwitchCampaign={onSwitchCampaign}
          />
        ) : (
          <HomePage campaignName={campaign.name} noteCount={lookup.notes.length} />
        )}
      </main>
      <TemplatePicker
        open={pickerOpen}
        onPick={(template) => action.run(() => createFromTemplate(template))}
        onClose={() => setPickerOpen(false)}
      />
      <NewMapDialog request={mapDialog} onCreate={createMapFromDialog} onClose={() => setMapDialog(null)} />
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        notes={lookup?.notes ?? NO_NOTES}
        notesById={notesById ?? NO_NOTES_BY_ID}
        recentNoteIds={campaign.recentNoteIds}
        titleOf={titleOf}
        onCreate={(title) => action.run(() => createBlankNote(title))}
      />
    </div>
  );
}

function HomePage({ campaignName, noteCount }: { campaignName: string; noteCount: number }) {
  const shortcut = (
    <>
      <kbd>Ctrl+N</kbd> (or <kbd>Alt+N</kbd>)
    </>
  );
  return (
    <div className="page-message">
      <h1>{campaignName || 'Untitled campaign'}</h1>
      {noteCount === 0 ? (
        <>
          <p>No notes yet. Press {shortcut} to create your first one.</p>
          <p>
            Or add the sample campaign from <a href={CAMPAIGN_HREF}>Campaigns &amp; backups</a> to see how things fit
            together.
          </p>
        </>
      ) : (
        <p>
          Press <kbd>Ctrl+K</kbd> to find a note, pick one from the sidebar, or press {shortcut} to create one.
        </p>
      )}
    </div>
  );
}
