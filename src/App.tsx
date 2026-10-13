import { useEffect, useState } from 'react';
import { NotePage } from './components/NotePage';
import { Sidebar } from './components/Sidebar';
import { TemplatePicker } from './components/TemplatePicker';
import { createNote } from './db/notes';
import type { Campaign, TemplateType } from './db/schema';
import { useCampaign, useMaps, useNoteLookup } from './hooks/useCampaignData';
import { useRoute } from './hooks/useRoute';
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

function CampaignView({ campaign }: { campaign: Campaign }) {
  const route = useRoute();
  const lookup = useNoteLookup(campaign.id);
  const maps = useMaps(campaign.id);
  const [pickerOpen, setPickerOpen] = useState(false);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (isNewNoteShortcut(event)) {
        event.preventDefault();
        setPickerOpen(true);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  async function createFromTemplate(template: TemplateType) {
    setPickerOpen(false);
    const note = await createNote({ campaignId: campaign.id, title: '', template });
    openNote(note.id);
  }

  return (
    <div className="app-layout">
      <Sidebar
        campaignName={campaign.name}
        notes={lookup?.notes ?? []}
        activeNoteId={route.page === 'note' ? route.noteId : undefined}
        onNewNote={() => setPickerOpen(true)}
      />
      <main className="main-pane">
        {!lookup ? (
          <p className="page-message">Loading…</p>
        ) : route.page === 'note' ? (
          <NotePage noteId={route.noteId} lookup={lookup} maps={maps} />
        ) : (
          <HomePage campaignName={campaign.name} noteCount={lookup.notes.length} />
        )}
      </main>
      <TemplatePicker
        open={pickerOpen}
        onPick={(template) => void createFromTemplate(template)}
        onClose={() => setPickerOpen(false)}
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
        <p>Pick a note from the sidebar, or press {shortcut} to create one.</p>
      )}
    </div>
  );
}
