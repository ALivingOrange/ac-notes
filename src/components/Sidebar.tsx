import { TEMPLATE_LABELS, type Note } from '../db/schema';
import { noteHref } from '../lib/routes';

interface SidebarProps {
  campaignName: string;
  /** Sorted by title. */
  notes: Note[];
  activeNoteId: string | undefined;
  onNewNote: () => void;
}

export function Sidebar({ campaignName, notes, activeNoteId, onNewNote }: SidebarProps) {
  return (
    <aside className="sidebar">
      <header className="sidebar-header">
        <a className="app-name" href="#/">
          AC Notes
        </a>
        <span className="campaign-name">{campaignName}</span>
      </header>

      <button type="button" className="primary-button new-note-button" onClick={onNewNote} title="Ctrl+N (or Alt+N)">
        New note <kbd>Ctrl+N</kbd>
      </button>

      <nav className="note-list" aria-labelledby="note-list-heading">
        <h2 id="note-list-heading">
          Notes <span className="count">{notes.length}</span>
        </h2>
        {notes.length === 0 ? (
          <p className="muted">No notes yet.</p>
        ) : (
          <ul>
            {notes.map((note) => (
              <li key={note.id}>
                <a href={noteHref(note.id)} aria-current={note.id === activeNoteId ? 'page' : undefined}>
                  <span className="note-list-title">{note.title || 'Untitled'}</span>
                  <span className="template-tag">{TEMPLATE_LABELS[note.template]}</span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </nav>
    </aside>
  );
}
