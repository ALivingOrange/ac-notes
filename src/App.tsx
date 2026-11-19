import { useEffect, useState } from 'react';
import { BugReportForm } from './components/bugReport/BugReportForm';
import { BugReportPage } from './components/bugReport/BugReportPage';
import { CrashBoundary } from './components/bugReport/CrashBoundary';
import { ResetPasswordPage, VerifyEmailPage } from './components/campaigns/EmailLinkPages';
import { CampaignPage } from './components/campaigns/CampaignPage';
import { ActionErrorText } from './components/common/ActionErrorText';
import { ConfirmProvider } from './components/common/ConfirmDialog';
import { ShortcutKeys } from './components/common/ShortcutKeys';
import { CommandPalette } from './components/layout/CommandPalette';
import { PanelRail } from './components/layout/PanelToggle';
import { Sidebar } from './components/layout/Sidebar';
import { TemplatePicker } from './components/layout/TemplatePicker';
import { MapPage } from './components/maps/MapPage';
import { NewMapDialog, type NewMapRequest } from './components/maps/NewMapDialog';
import { NoteUndoProvider } from './components/notes/NoteUndo';
import { NotePage } from './components/notes/NotePage';
import { SettingsPage } from './components/settings/SettingsPage';
import { Tutorial } from './components/tutorial/Tutorial';
import { setActiveSession } from './db/campaigns';
import { createMap } from './db/maps';
import { createNote, startNewSession } from './db/notes';
import type { Campaign, CampaignMap, Note, TemplateType } from './db/schema';
import { useActionError } from './hooks/useActionError';
import { useDocumentTitle } from './hooks/useDocumentTitle';
import { TagPage } from './components/tags/TagPage';
import { TagsPage } from './components/tags/TagsPage';
import { useCampaign, useLiveCampaign, useMaps, useNoteLookup, useSessionItems } from './hooks/useCampaignData';
import { usePanelOpen } from './hooks/usePreference';
import { useRoute } from './hooks/useRoute';
import { useSettings } from './hooks/useSettings';
import { useStorageStatus, type StorageStatus } from './hooks/useStorageStatus';
import { useTutorialState } from './hooks/useTutorial';
import { activeSession } from './lib/automation';
import { documentTitle } from './lib/documentTitle';
import { recordError } from './lib/errorLog';
import { isTyping } from './lib/isTyping';
import type { TitleLookup } from './lib/noteSummary';
import { loadPreference, OPEN_CAMPAIGN_KEY, savePreference } from './lib/preferences';
import { loadSession, syncServerUrl } from './lib/cloudSettings';
import { CAMPAIGN_HREF, ONLINE_BACKUP_HREF, openMap, openNote, SETTINGS_HREF } from './lib/routes';
import { matchesShortcut, type ShortcutSettings } from './lib/shortcuts';
import { FRESH_TUTORIAL } from './lib/tutorial';

/** An open new-map dialog, and what to do with the map once it's created (default: open it). */
interface MapDialogState extends NewMapRequest {
  onCreated?: (map: CampaignMap) => void;
}

// Stand-ins while the notes load, kept stable so memoized children don't recompute.
const NO_NOTES: Note[] = [];
const NO_NOTES_BY_ID = new Map<string, Note>();
const NO_TITLES: TitleLookup = () => undefined;

export default function App() {
  const [preferredId, setPreferredId] = useState(() => loadPreference(OPEN_CAMPAIGN_KEY));
  const { campaign, error } = useCampaign(preferredId);
  const storage = useStorageStatus();

  // Reopen the same campaign next time.
  const openId = campaign?.id;
  useEffect(() => {
    if (openId) savePreference(OPEN_CAMPAIGN_KEY, openId);
  }, [openId]);

  useEffect(() => {
    if (error) recordError(error, 'opening the database');
  }, [error]);

  if (error) {
    return (
      <div className="page-message">
        <h1>Couldn’t open your notes</h1>
        <p>The browser’s database isn’t available: {error.message}</p>
        <BugReportForm />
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
  const { shortcuts } = useSettings();
  const [tutorial, setTutorial] = useTutorialState();
  const action = useActionError();

  const notesById = lookup?.notesById;
  const session = activeSession(campaign, notesById ?? NO_NOTES_BY_ID);
  const sessionItemList = useSessionItems(session, notesById ?? NO_NOTES_BY_ID, maps);
  // The tab is named after the open note or map; it follows renames once they are saved.
  useDocumentTitle(documentTitle(route, lookup));

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented) return;
      const typing = isTyping(event.target);
      if (matchesShortcut(event, shortcuts.newNote, typing)) {
        event.preventDefault();
        setPaletteOpen(false);
        setPickerOpen(true);
      } else if (matchesShortcut(event, shortcuts.search, typing)) {
        event.preventDefault();
        setPickerOpen(false);
        setPaletteOpen(true);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [shortcuts]);

  async function createBlankNote(title: string) {
    const note = await createNote({ campaignId: campaign.id, title, template: 'blank' });
    openNote(note.id);
  }

  async function createMapFromDialog(title: string, image: Blob) {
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
    <ConfirmProvider>
      <NoteUndoProvider>
        <div className="app-layout">
          {sidebarOpen ? (
            <Sidebar
              campaignId={campaign.id}
              campaignName={campaign.name}
              notes={lookup?.notes ?? NO_NOTES}
              notesById={notesById ?? NO_NOTES_BY_ID}
              favoriteNoteIds={campaign.favoriteNoteIds}
              recentNoteIds={campaign.recentNoteIds}
              maps={maps}
              activeSession={session}
              sessionItems={sessionItemList}
              storage={storage}
              activeNoteId={route.page === 'note' ? route.noteId : undefined}
              activeMapId={route.page === 'map' ? route.mapId : undefined}
              shortcuts={shortcuts}
              onNewNote={() => setPickerOpen(true)}
              onNewMap={() => setMapDialog({})}
              onSearch={() => setPaletteOpen(true)}
              onStartSession={(title) => action.run(() => startNewSession(campaign.id, title))}
              onEndSession={() => action.run(() => setActiveSession(campaign.id, undefined))}
              onHide={() => setSidebarOpen(false)}
              onReplayTutorial={() => setTutorial(FRESH_TUTORIAL)}
            />
          ) : (
            <PanelRail side="left" label="Sidebar" onShow={() => setSidebarOpen(true)} />
          )}
          <main className="main-pane">
            <ActionErrorText error={action.error} className="page-error" />
            {/* Crashing on one page leaves the sidebar working, and going to another page clears it. */}
            <CrashBoundary key={window.location.hash}>
              {!lookup ? (
                <p className="page-message">Loading…</p>
              ) : route.page === 'note' ? (
                <NotePage
                  key={route.noteId}
                  noteId={route.noteId}
                  campaignId={campaign.id}
                  onSwitchCampaign={onSwitchCampaign}
                  lookup={lookup}
                  favoriteNoteIds={campaign.favoriteNoteIds}
                  activeSessionId={session?.id}
                  session={session}
                  sessionItems={sessionItemList}
                />
              ) : route.page === 'map' ? (
                <MapPage
                  key={route.mapId}
                  mapId={route.mapId}
                  campaignId={campaign.id}
                  onSwitchCampaign={onSwitchCampaign}
                  lookup={lookup}
                  session={session}
                  sessionItems={sessionItemList}
                  onNewMap={(initialTitle, onCreated) => setMapDialog({ initialTitle, onCreated })}
                />
              ) : route.page === 'tag' ? (
                <TagPage notes={lookup.notes} path={route.path} />
              ) : route.page === 'tags' ? (
                <TagsPage notes={lookup.notes} />
              ) : route.page === 'verifyEmail' ? (
                <VerifyEmailPage key={route.token} token={route.token} />
              ) : route.page === 'resetPassword' ? (
                <ResetPasswordPage key={route.token} token={route.token} />
              ) : route.page === 'settings' ? (
                <SettingsPage />
              ) : route.page === 'reportBug' ? (
                <BugReportPage />
              ) : route.page === 'campaign' ? (
                <CampaignPage
                  campaign={campaign}
                  noteCount={lookup.notes.length}
                  mapCount={maps.length}
                  storage={storage}
                  section={route.section}
                  onSwitchCampaign={onSwitchCampaign}
                />
              ) : (
                <HomePage campaignName={campaign.name} noteCount={lookup.notes.length} shortcuts={shortcuts} />
              )}
            </CrashBoundary>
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
            maps={maps}
            recentNoteIds={campaign.recentNoteIds}
            titleOf={lookup?.titleOf ?? NO_TITLES}
            onCreate={(title) => action.run(() => createBlankNote(title))}
          />
          <Tutorial state={tutorial} onChange={setTutorial} shortcuts={shortcuts} />
        </div>
      </NoteUndoProvider>
    </ConfirmProvider>
  );
}

interface HomePageProps {
  campaignName: string;
  noteCount: number;
  shortcuts: ShortcutSettings;
}

function HomePage({ campaignName, noteCount, shortcuts }: HomePageProps) {
  // Shortcuts can be removed in Settings; then the sidebar buttons are mentioned instead.
  const newNote =
    shortcuts.newNote.length > 0 ? (
      <>
        press <ShortcutKeys bindings={shortcuts.newNote} />
      </>
    ) : (
      'click New note'
    );
  const search =
    shortcuts.search.length > 0 ? (
      <>
        Press <ShortcutKeys bindings={shortcuts.search} /> to find a note,
      </>
    ) : (
      'Search for a note,'
    );
  return (
    <div className="page-message">
      <h1>{campaignName || 'Untitled campaign'}</h1>
      {noteCount === 0 ? (
        <>
          <p>No notes yet. To create your first one, {newNote}.</p>
          <p>
            The sample campaign from <a href={CAMPAIGN_HREF}>Campaigns &amp; backups</a> can show how it works with a
            few notes and maps.
          </p>
          {/* On a new computer, the way back to campaigns backed up elsewhere. */}
          {syncServerUrl() && !loadSession() && (
            <p>
              Already backed up online? <a href={ONLINE_BACKUP_HREF}>Log in to restore your campaigns</a>.
            </p>
          )}
        </>
      ) : (
        <p>
          {search} pick one from the sidebar, or {newNote} to create one.
        </p>
      )}
      <p className="muted">
        Shortcuts can be changed in <a href={SETTINGS_HREF}>Settings</a>.
      </p>
    </div>
  );
}
