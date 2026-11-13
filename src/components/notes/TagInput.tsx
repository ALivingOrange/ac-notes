import { useId, useState, type KeyboardEvent } from 'react';
import { searchByName } from '../../lib/search';
import { tagHref } from '../../lib/routes';
import { normalizeTag, tagKey } from '../../lib/tags';
import { optionId, stepIndex, SuggestionList, type Suggestion } from '../common/SuggestionList';

interface TagInputProps {
  id: string;
  tags: readonly string[];
  /** Every tag in the campaign, as shown, for suggestions. */
  campaignTags: readonly string[];
  onChange: (tags: string[]) => void;
}

const MAX_SUGGESTIONS = 8;

/** The note's tags as chips (each links to its tag page), with a box to add more. */
export function TagInput({ id, tags, campaignTags, onChange }: TagInputProps) {
  const listId = useId();
  const [query, setQuery] = useState('');
  // -1: nothing highlighted yet, so Enter adds what was typed.
  const [activeIndex, setActiveIndex] = useState(-1);
  const [focused, setFocused] = useState(false);

  const used = new Set(tags.map(tagKey));
  const candidates = campaignTags
    .filter((tag) => !used.has(tagKey(tag)))
    .map((tag) => ({ id: tagKey(tag), title: tag, aliases: [] as string[] }));
  const results = query.trim() === '' ? [] : searchByName(candidates, query, MAX_SUGGESTIONS);
  const suggestions: Suggestion[] = results.map((result) => ({ key: result.item.id, label: result.item.title }));
  const showList = focused && suggestions.length > 0;

  function add(text: string) {
    const tag = normalizeTag(text);
    if (tag !== '' && !used.has(tagKey(tag))) onChange([...tags, tag]);
    setQuery('');
    setActiveIndex(-1);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    const picked = showList ? results[activeIndex]?.item.title : undefined;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActiveIndex((current) =>
        current === -1 ? (step === 1 ? 0 : suggestions.length - 1) : stepIndex(current, suggestions.length, step),
      );
    } else if (event.key === 'Enter' || event.key === ',' || (event.key === 'Tab' && query.trim() !== '')) {
      event.preventDefault();
      add(picked ?? query);
    } else if (event.key === 'Escape' && showList) {
      event.preventDefault();
      event.stopPropagation();
      setActiveIndex(-1);
      setQuery('');
    } else if (event.key === 'Backspace' && query === '' && tags.length > 0) {
      onChange(tags.slice(0, -1));
    }
  }

  return (
    <div className="tag-input">
      {tags.map((tag) => (
        <span className="tag-chip" key={tagKey(tag)}>
          <a href={tagHref(tag)}>{tag}</a>
          <button
            type="button"
            aria-label={`Remove tag ${tag}`}
            onClick={() => onChange(tags.filter((other) => other !== tag))}
          >
            ×
          </button>
        </span>
      ))}
      <span className="tag-input-box">
        <input
          id={id}
          type="text"
          value={query}
          placeholder="Add a tag…"
          autoComplete="off"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={showList}
          aria-controls={showList ? listId : undefined}
          aria-activedescendant={showList && activeIndex >= 0 ? optionId(listId, activeIndex) : undefined}
          onChange={(event) => {
            setQuery(event.target.value);
            setActiveIndex(-1);
          }}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            setQuery('');
          }}
          onKeyDown={handleKeyDown}
        />
        {showList && (
          <SuggestionList
            id={listId}
            suggestions={suggestions}
            activeIndex={activeIndex}
            onPick={(index) => add(results[index]?.item.title ?? '')}
            onHover={setActiveIndex}
          />
        )}
      </span>
    </div>
  );
}
