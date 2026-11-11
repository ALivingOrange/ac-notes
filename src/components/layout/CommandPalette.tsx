import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { TEMPLATE_LABELS, type CampaignMap, type Note } from '../../db/schema';
import { bodyToPlainText, fieldTexts, noteSummary, type TitleLookup } from '../../lib/noteSummary';
import { openMap, openNote } from '../../lib/routes';
import {
  EMPTY_SEARCH_TEXT,
  searchPalette,
  toSearchText,
  type PaletteSearchable,
  type Snippet,
} from '../../lib/search';
import { optionId, stepIndex, SuggestionList, type Suggestion } from '../common/SuggestionList';

const MAX_RESULTS = 30;

type PaletteRecord = { kind: 'note'; note: Note } | { kind: 'map'; map: CampaignMap };

interface PaletteItem extends PaletteSearchable {
  record: PaletteRecord;
}

interface PaletteRow {
  record: PaletteRecord;
  /** Why this note matched, if not by its title or body. */
  matchNote?: string;
  /** The body text that matched. */
  snippet?: Snippet;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  /** Sorted by title. */
  notes: Note[];
  notesById: ReadonlyMap<string, Note>;
  maps: readonly CampaignMap[];
  /** Most recent first. Shown when nothing has been typed yet. */
  recentNoteIds: readonly string[];
  titleOf: TitleLookup;
  /** Creates a blank note with this title and opens it. Offered when nothing matches. */
  onCreate: (title: string) => void;
}

/**
 * Ctrl+K: search every note by title, alias, field value, or body text, and
 * every map by title, and open one with Enter. With an empty query it lists
 * recent notes, then the rest. When nothing matches, Enter creates a blank
 * note with the typed title.
 */
export function CommandPalette({
  open,
  onClose,
  notes,
  notesById,
  maps,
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

  // Built when the palette opens or the notes or maps change, not on every keystroke,
  // and not on every autosave while the palette is closed.
  const items = useMemo<PaletteItem[]>(() => {
    if (!open) return [];
    const noteItems = notes.map(
      (note): PaletteItem => ({
        kind: 'note',
        id: note.id,
        title: note.title,
        aliases: note.aliases,
        fields: fieldTexts(note, titleOf),
        body: toSearchText(bodyToPlainText(note.body, titleOf)),
        record: { kind: 'note', note },
      }),
    );
    const mapItems = maps.map(
      (map): PaletteItem => ({
        kind: 'map',
        id: map.id,
        title: map.title,
        aliases: [],
        fields: [],
        body: EMPTY_SEARCH_TEXT,
        record: { kind: 'map', map },
      }),
    );
    return [...noteItems, ...mapItems];
  }, [open, notes, maps, titleOf]);

  const rows = useMemo<PaletteRow[]>(() => {
    if (query.trim() === '') {
      const recent = recentNoteIds.flatMap((id) => notesById.get(id) ?? []);
      const recentIds = new Set(recent.map((note) => note.id));
      const rest = notes.filter((note) => !recentIds.has(note.id));
      return [...recent, ...rest].slice(0, MAX_RESULTS).map((note) => ({ record: { kind: 'note', note } }));
    }
    return searchPalette(items, query, MAX_RESULTS).map((result) => ({
      record: result.item.record,
      matchNote:
        result.matchedBy === 'alias'
          ? `alias “${result.matchedName}”`
          : result.matchedBy === 'field'
            ? `${result.matchedField}: ${result.matchedName}`
            : undefined,
      snippet: result.snippet,
    }));
  }, [query, items, notes, notesById, recentNoteIds]);

  const suggestions: Suggestion[] = rows.map(({ record, matchNote, snippet }) => {
    if (record.kind === 'map') {
      return { key: record.map.id, label: record.map.title || 'Untitled', detail: 'Map' };
    }
    const { note } = record;
    // A body match shows its snippet instead of the summary, which is often the same line.
    const summary = snippet ? '' : noteSummary(note, titleOf);
    // A field match is already visible in the summary, so don't repeat it.
    const showMatch = matchNote !== undefined && !summary.includes(matchNote);
    return {
      key: note.id,
      label: note.title || 'Untitled',
      detail: [TEMPLATE_LABELS[note.template], showMatch ? matchNote : '', summary].filter(Boolean).join(' · '),
      snippet,
    };
  });
  const newTitle = query.trim();
  const offerCreate = rows.length === 0 && newTitle !== '';
  if (offerCreate) {
    suggestions.push({ key: 'new', label: `New note “${newTitle}”` });
  }

  function pick(index: number) {
    const row = rows[index];
    if (row) {
      onClose();
      if (row.record.kind === 'map') openMap(row.record.map.id);
      else openNote(row.record.note.id);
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
      aria-label="Search notes and maps"
      onClose={onClose}
      onClick={(event) => event.target === event.currentTarget && onClose()}
    >
      <div className="dialog-content">
        <input
          ref={inputRef}
          className="palette-input"
          type="text"
          placeholder="Search notes and maps…"
          autoComplete="off"
          spellCheck={false}
          role="combobox"
          aria-label="Search notes and maps"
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
          <p className="palette-empty">No notes yet. You can type a title here to create one.</p>
        )}
        <p className="dialog-hint">
          <kbd>↑</kbd> <kbd>↓</kbd> to choose, <kbd>Enter</kbd> to select, <kbd>Esc</kbd> to close
        </p>
      </div>
    </dialog>
  );
}
