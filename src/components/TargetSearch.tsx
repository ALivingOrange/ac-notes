import { useId, useState, type KeyboardEvent } from 'react';
import type { LinkRef } from '../db/schema';
import { hasExactName, searchByName, type Searchable } from '../lib/search';
import { optionId, stepIndex, SuggestionList, type Suggestion } from './SuggestionList';

/** A note or map a pin can point at. */
export interface TargetOption extends Searchable {
  /** `id` is "<kind>:<record id>" so notes and maps can share one list. */
  ref: LinkRef;
  /** Shown under the title, e.g. "NPC" or "Map". */
  detail: string;
}

export function targetOptionId(ref: LinkRef): string {
  return `${ref.kind}:${ref.id}`;
}

interface TargetSearchProps {
  options: TargetOption[];
  onPick: (target: LinkRef) => void;
  /** Creates a blank note with the typed title. */
  onCreateNote: (title: string) => void;
  /** Starts creating a map with the typed title (it still needs an image). */
  onCreateMap: (title: string) => void;
  onCancel: () => void;
}

const MAX_SUGGESTIONS = 8;

type Choice = { type: 'existing'; ref: LinkRef } | { type: 'newNote' } | { type: 'newMap' };

/** Search box with an always-open list, for choosing what a pin points at. */
export function TargetSearch({ options, onPick, onCreateNote, onCreateMap, onCancel }: TargetSearchProps) {
  const listId = useId();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const title = query.trim();
  const results = searchByName(options, query, MAX_SUGGESTIONS);
  const choices: Choice[] = results.map((result) => ({ type: 'existing', ref: result.item.ref }));
  const suggestions: Suggestion[] = results.map((result) => ({
    key: result.item.id,
    label: result.item.title || 'Untitled',
    detail: result.matchedBy === 'alias' ? `${result.item.detail} · alias “${result.matchedName}”` : result.item.detail,
  }));
  if (title !== '' && !hasExactName(options, title)) {
    choices.push({ type: 'newNote' }, { type: 'newMap' });
    suggestions.push(
      { key: 'new-note', label: `New note “${title}”`, detail: 'Creates a blank note' },
      { key: 'new-map', label: `New map “${title}”…`, detail: 'Asks for an image' },
    );
  }

  function pick(index: number) {
    const choice = choices[index];
    if (choice?.type === 'existing') onPick(choice.ref);
    else if (choice?.type === 'newNote') onCreateNote(title);
    else if (choice?.type === 'newMap') onCreateMap(title);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((current) => stepIndex(current, suggestions.length, event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      pick(activeIndex);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    }
  }

  const hasResults = suggestions.length > 0;
  return (
    <div className="target-search">
      <input
        type="text"
        autoFocus
        value={query}
        placeholder="Search notes and maps…"
        autoComplete="off"
        spellCheck={false}
        role="combobox"
        aria-label="Pin target"
        aria-autocomplete="list"
        aria-expanded={hasResults}
        aria-controls={hasResults ? listId : undefined}
        aria-activedescendant={hasResults ? optionId(listId, activeIndex) : undefined}
        onChange={(event) => {
          setQuery(event.target.value);
          setActiveIndex(0);
        }}
        onKeyDown={handleKeyDown}
      />
      {hasResults ? (
        <SuggestionList
          id={listId}
          className="target-results"
          suggestions={suggestions}
          activeIndex={activeIndex}
          onPick={pick}
          onHover={setActiveIndex}
        />
      ) : (
        <p className="muted target-empty">Type a name to create a note or map.</p>
      )}
    </div>
  );
}
