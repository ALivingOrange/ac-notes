import { useId, useState, type KeyboardEvent } from 'react';
import { LOCATION_FIELD_KEYS, TEMPLATES, type LinkRef, type TemplateType } from '../db/schema';
import { hasExactName, searchByName, type Searchable } from '../lib/search';
import { optionId, stepIndex, SuggestionList, type Suggestion } from './SuggestionList';
import { TEMPLATE_BLURBS, TemplateChoices } from './TemplateChoices';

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
  /** Creates a note with the typed title and the chosen template. */
  onCreateNote: (title: string, template: TemplateType) => void;
  /** Starts creating a map with the typed title (it still needs an image). */
  onCreateMap: (title: string) => void;
  onCancel: () => void;
  /**
   * Title of the location the map shows, if it has one. New notes start out
   * there, and the template list says so.
   */
  mapLocationTitle?: string;
}

const MAX_SUGGESTIONS = 8;

type Choice = { type: 'existing'; ref: LinkRef } | { type: 'newNote' } | { type: 'newMap' };

/**
 * Search box with an always-open list, for choosing what a pin points at.
 * Choosing "New note" then asks for the note's template.
 */
export function TargetSearch({ options, onPick, onCreateNote, onCreateMap, onCancel, mapLocationTitle }: TargetSearchProps) {
  const listId = useId();
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  /** Set once "New note" is chosen: the title of the note waiting for a template. */
  const [newNoteTitle, setNewNoteTitle] = useState<string>();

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
      { key: 'new-note', label: `New note “${title}”…`, detail: 'Asks for a template' },
      { key: 'new-map', label: `New map “${title}”…`, detail: 'Asks for an image' },
    );
  }

  function pick(index: number) {
    const choice = choices[index];
    if (choice?.type === 'existing') onPick(choice.ref);
    else if (choice?.type === 'newNote') setNewNoteTitle(title);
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

  /** What each template shows in the template step: where the note will start out, if anywhere. */
  function describeTemplate(template: TemplateType): string {
    const fieldKey = LOCATION_FIELD_KEYS[template];
    const field = TEMPLATES[template].find((candidate) => candidate.key === fieldKey);
    return field && mapLocationTitle !== undefined ? `${field.label}: ${mapLocationTitle}` : TEMPLATE_BLURBS[template];
  }

  if (newNoteTitle !== undefined) {
    return (
      <div className="target-search">
        <p className="target-step-title">
          New note “{newNoteTitle}”
          <button type="button" className="small-button" onClick={() => setNewNoteTitle(undefined)}>
            Back
          </button>
        </p>
        <TemplateChoices
          autoFocus
          describe={describeTemplate}
          onPick={(template) => onCreateNote(newNoteTitle, template)}
        />
      </div>
    );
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
