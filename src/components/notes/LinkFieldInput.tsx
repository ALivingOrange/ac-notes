import { useId, useRef, useState, type KeyboardEvent } from 'react';
import { TEMPLATE_LABELS, type LinkKind, type LinkRef, type TemplateType } from '../../db/schema';
import { DELETED_LABEL } from '../../lib/format';
import { fieldSearchPlaceholder, searchFieldOptions, suggestionDetail, type LinkOption } from '../../lib/linkOptions';
import { noteHref } from '../../lib/routes';
import { hasExactName } from '../../lib/search';
import { optionId, stepIndex, SuggestionList, type Suggestion } from '../common/SuggestionList';
import { MapThumbnail } from '../maps/MapThumbnail';

interface LinkFieldInputProps {
  id: string;
  kind: LinkKind;
  value: LinkRef | undefined;
  /** Everything of `kind` that could be linked. */
  options: LinkOption[];
  /** Left out of the dropdown (a note shouldn't link to itself). */
  excludeId?: string;
  onChange: (value: LinkRef | undefined) => void;
  /**
   * Notes only: the templates searched (an exact title or alias of any note
   * still matches), and the first is the template of a created note.
   */
  templates?: readonly TemplateType[];
  /** If given, the dropdown offers to create a note with the typed title, of `template`. */
  onCreate?: (title: string, template: TemplateType) => Promise<LinkRef>;
}

const MAX_SUGGESTIONS = 8;

/** A link-typed template field: shows the linked record, or a search box to pick one. */
export function LinkFieldInput({
  id,
  kind,
  value,
  options,
  excludeId,
  templates,
  onChange,
  onCreate,
}: LinkFieldInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);

  const candidates = options.filter((option) => option.ref.id !== excludeId);
  const results = searchFieldOptions(candidates, query, templates, MAX_SUGGESTIONS);
  const createTemplate: TemplateType = templates?.[0] ?? 'blank';
  const offerCreate = onCreate !== undefined && query.trim() !== '' && !hasExactName(candidates, query);
  const suggestions: Suggestion[] = results.map((result) => ({
    key: result.item.id,
    label: result.item.title || 'Untitled',
    detail: suggestionDetail(result),
  }));
  if (offerCreate) {
    const detail =
      createTemplate === 'blank'
        ? 'Creates a blank note'
        : `Creates a ${TEMPLATE_LABELS[createTemplate].toLowerCase()}`;
    suggestions.push({ key: 'new', label: `New note “${query.trim()}”`, detail });
  }

  const showSearch = searching || value === undefined;
  const showList = searching && suggestions.length > 0;

  function startSearch() {
    setSearching(true);
    setQuery('');
    setActiveIndex(0);
    // Wait for the input to appear before focusing it.
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  function stopSearch() {
    setSearching(false);
    setQuery('');
  }

  async function pick(index: number) {
    const result = results[index];
    stopSearch();
    if (result) {
      onChange(result.item.ref);
    } else if (onCreate) {
      onChange(await onCreate(query.trim(), createTemplate));
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!searching) setSearching(true);
      setActiveIndex((current) => stepIndex(current, suggestions.length, event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Enter' && showList) {
      event.preventDefault();
      void pick(activeIndex);
    } else if (event.key === 'Escape' && searching) {
      event.preventDefault();
      event.stopPropagation();
      stopSearch();
    }
  }

  if (!showSearch && value) {
    const linked = options.find((option) => option.ref.id === value.id);
    const buttons = (
      <>
        <button type="button" className="small-button" id={id} onClick={startSearch}>
          Change
        </button>
        <button type="button" className="small-button" aria-label="Remove link" onClick={() => onChange(undefined)}>
          ×
        </button>
      </>
    );
    if (!linked) {
      return (
        <div className="link-field">
          <span className="link-chip link-chip-broken" title="This link’s target no longer exists.">
            {DELETED_LABEL[kind]}
          </span>
          {buttons}
        </div>
      );
    }
    if (kind === 'map') {
      return (
        <div className="link-field link-field-map">
          <MapThumbnail mapId={linked.ref.id} title={linked.title} />
          <div className="link-field-buttons">{buttons}</div>
        </div>
      );
    }
    return (
      <div className="link-field">
        <a className="link-chip" href={noteHref(linked.ref.id)}>
          {linked.title || 'Untitled'}
        </a>
        {buttons}
      </div>
    );
  }

  return (
    <div className="link-field link-field-searching">
      <input
        ref={inputRef}
        id={id}
        type="text"
        value={query}
        placeholder={
          kind === 'map' ? (options.length === 0 ? 'No maps yet' : 'Search maps…') : fieldSearchPlaceholder(templates)
        }
        autoComplete="off"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={showList}
        aria-controls={showList ? listId : undefined}
        aria-activedescendant={showList ? optionId(listId, activeIndex) : undefined}
        onChange={(event) => {
          setQuery(event.target.value);
          setSearching(true);
          setActiveIndex(0);
        }}
        onFocus={() => setSearching(true)}
        onBlur={stopSearch}
        onKeyDown={handleKeyDown}
      />
      {showList && (
        <SuggestionList
          id={listId}
          suggestions={suggestions}
          activeIndex={activeIndex}
          onPick={(index) => void pick(index)}
          onHover={setActiveIndex}
        />
      )}
    </div>
  );
}
