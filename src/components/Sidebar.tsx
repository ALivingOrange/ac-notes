import { useId } from 'react';
import { TEMPLATE_LABELS, type CampaignMap, type Note } from '../db/schema';
import { mapHref, noteHref } from '../lib/routes';

interface SidebarProps {
  campaignName: string;
  /** Sorted by title. */
  notes: Note[];
  notesById: ReadonlyMap<string, Note>;
  favoriteNoteIds: readonly string[];
  /** Most recent first. */
  recentNoteIds: readonly string[];
  /** Sorted by title. */
  maps: CampaignMap[];
  activeNoteId: string | undefined;
  activeMapId: string | undefined;
  onNewNote: () => void;
  onNewMap: () => void;
  onSearch: () => void;
}

export function Sidebar({
  campaignName,
  notes,
  notesById,
  favoriteNoteIds,
  recentNoteIds,
  maps,
  activeNoteId,
  activeMapId,
  onNewNote,
  onNewMap,
  onSearch,
}: SidebarProps) {
  // Ids of deleted notes are skipped. `notes` is sorted by title, so favorites are too.
  const favoriteIds = new Set(favoriteNoteIds);
  const favorites = notes.filter((note) => favoriteIds.has(note.id));
  const recents = recentNoteIds.flatMap((id) => notesById.get(id) ?? []);
  const needsTemplate = notes.filter((note) => note.template === 'blank');

  return (
    <aside className="sidebar">
      <header className="sidebar-header">
        <a className="app-name" href="#/">
          AC Notes
        </a>
        <span className="campaign-name">{campaignName}</span>
      </header>

      <div className="sidebar-actions">
        <button type="button" className="primary-button sidebar-button" onClick={onNewNote} title="Ctrl+N (or Alt+N)">
          New note <kbd>Ctrl+N</kbd>
        </button>
        <button type="button" className="small-button sidebar-button" onClick={onSearch} title="Ctrl+K">
          Search <kbd>Ctrl+K</kbd>
        </button>
        <button type="button" className="small-button sidebar-button" onClick={onNewMap}>
          New map
        </button>
      </div>

      {favorites.length > 0 && <NoteList heading="Favorites" notes={favorites} activeNoteId={activeNoteId} />}
      {recents.length > 0 && <NoteList heading="Recent" notes={recents} activeNoteId={activeNoteId} />}
      <MapList maps={maps} activeMapId={activeMapId} />
      {needsTemplate.length > 0 && (
        <NoteList heading="Needs a template" notes={needsTemplate} activeNoteId={activeNoteId} showCount />
      )}
      <NoteList
        heading="Notes"
        notes={notes}
        activeNoteId={activeNoteId}
        showCount
        emptyText="No notes yet."
        showTemplate
      />
    </aside>
  );
}

interface NoteListProps {
  heading: string;
  notes: Note[];
  activeNoteId: string | undefined;
  showCount?: boolean;
  showTemplate?: boolean;
  emptyText?: string;
}

function NoteList({ heading, notes, activeNoteId, showCount, showTemplate, emptyText }: NoteListProps) {
  const headingId = useId();
  return (
    <nav className="note-list" aria-labelledby={headingId}>
      <h2 id={headingId}>
        {heading} {showCount && <span className="count">{notes.length}</span>}
      </h2>
      {notes.length === 0 ? (
        <p className="muted">{emptyText}</p>
      ) : (
        <ul>
          {notes.map((note) => (
            <li key={note.id}>
              <a href={noteHref(note.id)} aria-current={note.id === activeNoteId ? 'page' : undefined}>
                <span className="note-list-title">{note.title || 'Untitled'}</span>
                {showTemplate && <span className="template-tag">{TEMPLATE_LABELS[note.template]}</span>}
              </a>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}

function MapList({ maps, activeMapId }: { maps: CampaignMap[]; activeMapId: string | undefined }) {
  const headingId = useId();
  return (
    <nav className="note-list" aria-labelledby={headingId}>
      <h2 id={headingId}>
        Maps <span className="count">{maps.length}</span>
      </h2>
      {maps.length === 0 ? (
        <p className="muted">No maps yet.</p>
      ) : (
        <ul>
          {maps.map((map) => (
            <li key={map.id}>
              <a href={mapHref(map.id)} aria-current={map.id === activeMapId ? 'page' : undefined}>
                <span className="note-list-title">{map.title || 'Untitled'}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </nav>
  );
}
