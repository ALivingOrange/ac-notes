import { useEffect, useMemo, useState } from 'react';
import { CommandPalette } from './components/CommandPalette';
import { NotePage } from './components/NotePage';
import { Sidebar } from './components/Sidebar';
import { TemplatePicker } from './components/TemplatePicker';
import { createNote } from './db/notes';
import type { Campaign, Note, TemplateType } from './db/schema';
import { useCampaign, useLiveCampaign, useMaps, useNoteLookup } from './hooks/useCampaignData';
import { useRoute } from './hooks/useRoute';
import { makeTitleLookup } from './lib/noteSummary';
import { openNote } from './lib/routes';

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

// Stand-ins while the notes load, kept stable so memoized children don't recompute.
const NO_NOTES: Note[] = [];
const NO_NOTES_BY_ID = new Map<string, Note>();

export default function App() {
  const { campaign, error } = useCampaign();
  if (error) {
    return (
      <div className="page-message">
        <h1>Couldn’t open your notes</h1>
        <p>The browser’s database isn’t available: {error.message}</p>
      </div>
    );
  }
  if (!campaign) return <p className="page-message">Loading…</p>;
  return <CampaignView campaign={campaign} />;
}

function CampaignView({ campaign: initialCampaign }: { campaign: Campaign }) {
  const route = useRoute();
  const campaign = useLiveCampaign(initialCampaign);
  const lookup = useNoteLookup(campaign.id);
  const maps = useMaps(campaign.id);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);

  const notesById = lookup?.notesById;
  const titleOf = useMemo(
    () => makeTitleLookup(notesById ?? NO_NOTES_BY_ID, new Map(maps.map((map) => [map.id, map]))),
    [notesById, maps],
  );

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

  async function createFromTemplate(template: TemplateType) {
    setPickerOpen(false);
    const note = await createNote({ campaignId: campaign.id, title: '', template });
    openNote(note.id);
  }

  return (
    <div className="app-layout">
      <Sidebar
        campaignName={campaign.name}
        notes={lookup?.notes ?? NO_NOTES}
        notesById={notesById ?? NO_NOTES_BY_ID}
        favoriteNoteIds={campaign.favoriteNoteIds}
        recentNoteIds={campaign.recentNoteIds}
        activeNoteId={route.page === 'note' ? route.noteId : undefined}
        onNewNote={() => setPickerOpen(true)}
        onSearch={() => setPaletteOpen(true)}
      />
      <main className="main-pane">
        {!lookup ? (
          <p className="page-message">Loading…</p>
        ) : route.page === 'note' ? (
          <NotePage noteId={route.noteId} lookup={lookup} maps={maps} favoriteNoteIds={campaign.favoriteNoteIds} />
        ) : (
          <HomePage campaignName={campaign.name} noteCount={lookup.notes.length} />
        )}
      </main>
      <TemplatePicker
        open={pickerOpen}
        onPick={(template) => void createFromTemplate(template)}
        onClose={() => setPickerOpen(false)}
      />
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        notes={lookup?.notes ?? NO_NOTES}
        notesById={notesById ?? NO_NOTES_BY_ID}
        recentNoteIds={campaign.recentNoteIds}
        titleOf={titleOf}
        onCreate={(title) => void createBlankNote(title)}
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
      <h1>{campaignName}</h1>
      {noteCount === 0 ? (
        <p>No notes yet. Press {shortcut} to create your first one.</p>
      ) : (
        <p>
          Press <kbd>Ctrl+K</kbd> to find a note, pick one from the sidebar, or press {shortcut} to create one.
        </p>
      )}
    </div>
  );
}
