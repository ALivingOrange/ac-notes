import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { TEMPLATE_LABELS, type CampaignMap, type Note } from '../db/schema';
import { getCaretCoordinates } from '../lib/caret';
import { hasExactName, searchByName } from '../lib/search';
import { findOpenWikilink, wikilinkFor, type LinkCandidate, type NameIndex } from '../lib/wikilinks';
import { optionId, stepIndex, SuggestionList, type Suggestion } from './SuggestionList';

interface BodyEditorProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  notes: Note[];
  maps: CampaignMap[];
  nameIndex: NameIndex;
}

interface OpenLink {
  /** Index of the `[[` in the text. */
  start: number;
  query: string;
  /** Where to draw the dropdown, relative to the textarea. */
  top: number;
  left: number;
}

const MAX_SUGGESTIONS = 8;

/**
 * Replaces part of the textarea's text as if the user typed it, so Ctrl+Z
 * still works. `execCommand` is old but is the only way to keep the browser's
 * undo history; `setRangeText` is the fallback.
 */
function replaceText(textarea: HTMLTextAreaElement, start: number, end: number, text: string): void {
  textarea.focus();
  textarea.setSelectionRange(start, end);
  if (!document.execCommand('insertText', false, text)) {
    textarea.setRangeText(text, start, end, 'end');
    textarea.dispatchEvent(new Event('input', { bubbles: true }));
  }
}

/** Markdown textarea with `[[` autocomplete over note titles and aliases, and map titles. */
export function BodyEditor({ id, value, onChange, notes, maps, nameIndex }: BodyEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const listId = useId();
  const [openLink, setOpenLink] = useState<OpenLink | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  // The `[[` the user closed with Escape; it stays closed until they start another link.
  const [dismissedStart, setDismissedStart] = useState<number | null>(null);

  const candidates = useMemo<LinkCandidate[]>(
    () => [
      ...notes.map((note): LinkCandidate => ({ ...note, kind: 'note', detail: TEMPLATE_LABELS[note.template] })),
      ...maps.map((map): LinkCandidate => ({ ...map, kind: 'map', aliases: [], detail: 'Map' })),
    ],
    [notes, maps],
  );

  const query = openLink?.query ?? '';
  const results = openLink ? searchByName(candidates, query, MAX_SUGGESTIONS) : [];
  const offerNewNote = openLink !== null && query.trim() !== '' && !hasExactName(candidates, query);
  const suggestions: Suggestion[] = results.map((result) => ({
    key: `${result.item.kind}:${result.item.id}`,
    label: result.item.title || 'Untitled',
    detail:
      result.matchedBy === 'alias' ? `${result.item.detail} · alias “${result.matchedName}”` : result.item.detail,
  }));
  if (offerNewNote) {
    suggestions.push({
      key: 'new',
      label: `Link to new note “${query.trim()}”`,
      detail: 'The note is created when you click the link',
    });
  }
  const showList = openLink !== null && suggestions.length > 0;

  /** Opens, moves, or closes the dropdown to match the text and caret. */
  function refreshSuggestions() {
    const textarea = textareaRef.current;
    if (!textarea) return;
    const caret = textarea.selectionStart;
    const found = caret === textarea.selectionEnd ? findOpenWikilink(textarea.value, caret) : null;
    if (!found || found.start === dismissedStart) {
      setOpenLink(null);
      if (!found) setDismissedStart(null);
      return;
    }
    if (found.start !== openLink?.start || found.query !== openLink.query) setActiveIndex(0);
    const position = getCaretCoordinates(textarea, found.start);
    setOpenLink({
      start: found.start,
      query: found.query,
      top: position.top + position.lineHeight - textarea.scrollTop,
      left: Math.min(position.left - textarea.scrollLeft, Math.max(0, textarea.clientWidth - 280)),
    });
  }

  function pick(index: number) {
    const textarea = textareaRef.current;
    if (!textarea || !openLink) return;

    let linkText: string;
    const result = results[index];
    if (result) {
      const display = result.matchedBy === 'alias' ? result.matchedName : undefined;
      linkText = wikilinkFor(result.item, nameIndex, display);
    } else {
      linkText = `[[${query.trim()}]]`;
    }

    // Also replace a `]]` that is already right after the caret.
    const caret = textarea.selectionStart;
    const end = textarea.value.startsWith(']]', caret) ? caret + 2 : caret;
    setOpenLink(null);
    replaceText(textarea, openLink.start, end, linkText);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (!showList || !openLink) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((current) => stepIndex(current, suggestions.length, event.key === 'ArrowDown' ? 1 : -1));
    } else if (event.key === 'Enter' || event.key === 'Tab') {
      event.preventDefault();
      pick(activeIndex);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setDismissedStart(openLink.start);
      setOpenLink(null);
    }
  }

  return (
    <div className="body-editor">
      <textarea
        ref={textareaRef}
        id={id}
        className="body-textarea"
        value={value}
        placeholder="Write in markdown. Type [[ to link a note or map."
        spellCheck
        aria-autocomplete="list"
        aria-controls={showList ? listId : undefined}
        aria-activedescendant={showList ? optionId(listId, activeIndex) : undefined}
        onChange={(event) => {
          onChange(event.target.value);
          refreshSuggestions();
        }}
        onSelect={refreshSuggestions}
        onScroll={refreshSuggestions}
        onKeyDown={handleKeyDown}
        onBlur={() => setOpenLink(null)}
      />
      {showList && (
        <SuggestionList
          id={listId}
          suggestions={suggestions}
          activeIndex={activeIndex}
          onPick={pick}
          onHover={setActiveIndex}
          style={{ top: openLink.top, left: openLink.left }}
        />
      )}
    </div>
  );
}
