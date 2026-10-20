import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { TEMPLATE_LABELS, type Note } from '../../db/schema';
import { fieldTexts, noteSummary, type TitleLookup } from '../../lib/noteSummary';
import { openNote } from '../../lib/routes';
import { searchWithFields, type FieldSearchable } from '../../lib/search';
import { optionId, stepIndex, SuggestionList, type Suggestion } from '../common/SuggestionList';

const MAX_RESULTS = 30;

interface PaletteItem extends FieldSearchable {
  note: Note;
}

interface PaletteRow {
  note: Note;
  /** Why this note matched, if not by its title. */
  matchNote?: string;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  /** Sorted by title. */
  notes: Note[];
  notesById: ReadonlyMap<string, Note>;
  /** Most recent first. Shown when nothing has been typed yet. */
  recentNoteIds: readonly string[];
  titleOf: TitleLookup;
  /** Creates a blank note with this title and opens it. Offered when nothing matches. */
  onCreate: (title: string) => void;
}

/**
 * Ctrl+K: search every note by title, alias, or field value, and open one
 * with Enter. With an empty query it lists recent notes, then the rest. When
 * nothing matches, Enter creates a blank note with the typed title.
 */
export function CommandPalette({
  open,
  onClose,
  notes,
  notesById,
  recentNoteIds,
  titleOf,
  onCreate,
}: CommandPaletteProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setQuery('');
      setActiveIndex(0);
      dialog.showModal();
      inputRef.current?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  const items = useMemo<PaletteItem[]>(
    () => notes.map((note) => ({ id: note.id, title: note.title, aliases: note.aliases, fields: fieldTexts(note, titleOf), note })),
    [notes, titleOf],
  );

  const rows = useMemo<PaletteRow[]>(() => {
    if (query.trim() === '') {
      const recent = recentNoteIds.flatMap((id) => notesById.get(id) ?? []);
      const recentIds = new Set(recent.map((note) => note.id));
      const rest = notes.filter((note) => !recentIds.has(note.id));
      return [...recent, ...rest].slice(0, MAX_RESULTS).map((note) => ({ note }));
    }
    return searchWithFields(items, query, MAX_RESULTS).map((result) => ({
      note: result.item.note,
      matchNote:
        result.matchedBy === 'alias'
          ? `alias “${result.matchedName}”`
          : result.matchedBy === 'field'
            ? `${result.matchedField}: ${result.matchedName}`
            : undefined,
    }));
  }, [query, items, notes, notesById, recentNoteIds]);

  const suggestions: Suggestion[] = rows.map(({ note, matchNote }) => {
    const summary = noteSummary(note, titleOf);
    // A field match is already visible in the summary, so don't repeat it.
    const showMatch = matchNote !== undefined && !summary.includes(matchNote);
    return {
      key: note.id,
      label: note.title || 'Untitled',
      detail: [TEMPLATE_LABELS[note.template], showMatch ? matchNote : '', summary].filter(Boolean).join(' · '),
    };
  });
  const newTitle = query.trim();
  const offerCreate = rows.length === 0 && newTitle !== '';
  if (offerCreate) {
    suggestions.push({ key: 'new', label: `New note “${newTitle}”`, detail: 'Creates a blank note' });
  }

  function pick(index: number) {
    const row = rows[index];
    if (row) {
      onClose();
      openNote(row.note.id);
    } else if (offerCreate) {
      onClose();
      onCreate(newTitle);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((current) => stepIndex(current, suggestions.length, event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      pick(activeIndex);
    }
  }

  const hasResults = suggestions.length > 0;
  return (
    // Escape is handled by the browser's <dialog>, which then fires `onClose`.
    <dialog
      ref={dialogRef}
      className="modal command-palette"
      aria-label="Search notes"
      onClose={onClose}
      onClick={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="dialog-content">
        <input
          ref={inputRef}
          className="palette-input"
          type="text"
          placeholder="Search notes by title, alias, or field…"
          autoComplete="off"
          spellCheck={false}
          role="combobox"
          aria-label="Search notes"
          aria-autocomplete="list"
          aria-expanded={hasResults}
          aria-controls={hasResults ? listId : undefined}
          aria-activedescendant={hasResults ? optionId(listId, activeIndex) : undefined}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(0);
          }}
          onKeyDown={handleKeyDown}
        />
        {hasResults ? (
          <SuggestionList
            id={listId}
            className="palette-results"
            suggestions={suggestions}
            activeIndex={activeIndex}
            onPick={pick}
            onHover={setActiveIndex}
          />
        ) : (
          <p className="palette-empty">No notes yet. Type a title to create one.</p>
        )}
        <p className="dialog-hint">
          <kbd>↑</kbd> <kbd>↓</kbd> to choose, <kbd>Enter</kbd> to open (or create), <kbd>Esc</kbd> to close
        </p>
      </div>
    </dialog>
  );
}
