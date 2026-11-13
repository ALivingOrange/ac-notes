import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from 'react';
import { useSettings } from '../../hooks/useSettings';
import { getCaretCoordinates } from '../../lib/caret';
import { recordError } from '../../lib/errorLog';
import { suggestionDetail, type LinkOption } from '../../lib/linkOptions';
import { noteImageFiles } from '../../lib/noteImages';
import { hasExactName, searchByName } from '../../lib/search';
import { formatBindings, matchesShortcut } from '../../lib/shortcuts';
import { findOpenWikilink, wikilinkFor, type NameIndex } from '../../lib/wikilinks';
import { optionId, stepIndex, SuggestionList, type Suggestion } from '../common/SuggestionList';

interface BodyEditorProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  /** The notes and maps the `[[` autocomplete offers. */
  options: LinkOption[];
  nameIndex: NameIndex;
  /** Stores an image file for the note and returns the markdown that shows it. */
  onAddImage: (file: File) => Promise<string>;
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

/** Picture types the file picker offers (exact types only; see isNoteImageType). */
export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif,image/avif,image/apng,image/bmp,image/svg+xml';

function hasFiles(transfer: DataTransfer): boolean {
  return Array.from(transfer.types).includes('Files');
}

/**
 * Markdown textarea with `[[` autocomplete over note titles and aliases, and
 * map titles. Images can be pasted, dropped, or chosen with Add image: each is
 * stored first, then its markdown goes in at the caret, so it never shows
 * broken while saving.
 */
export function BodyEditor({ id, value, onChange, options, nameIndex, onAddImage }: BodyEditorProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  // The latest text, for adding an image's markdown after the textarea is gone (switched to Preview).
  const valueRef = useRef(value);
  useEffect(() => {
    valueRef.current = value;
  });
  const [addingImages, setAddingImages] = useState(0);
  const [imageError, setImageError] = useState<string | null>(null);
  const listId = useId();
  const [openLink, setOpenLink] = useState<OpenLink | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  // The `[[` the user closed with Escape; it stays closed until they start another link.
  const [dismissedStart, setDismissedStart] = useState<number | null>(null);

  const query = openLink?.query ?? '';
  const results = openLink ? searchByName(options, query, MAX_SUGGESTIONS) : [];
  const offerNewNote = openLink !== null && query.trim() !== '' && !hasExactName(options, query);
  const suggestions: Suggestion[] = results.map((result) => ({
    key: result.item.id,
    label: result.item.title || 'Untitled',
    detail: suggestionDetail(result),
  }));
  if (offerNewNote) {
    suggestions.push({
      key: 'new',
      label: `Link to new note “${query.trim()}”`,
      detail: 'The note will be created if this is clicked on.',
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
      linkText = wikilinkFor({ ...result.item.ref, title: result.item.title }, nameIndex, display);
    } else {
      linkText = `[[${query.trim()}]]`;
    }

    // Also replace a `]]` that is already right after the caret.
    const caret = textarea.selectionStart;
    const end = textarea.value.startsWith(']]', caret) ? caret + 2 : caret;
    setOpenLink(null);
    replaceText(textarea, openLink.start, end, linkText);
  }

  /** Stores the image files, then puts their markdown at the caret, one per line. */
  async function addImages(files: File[]) {
    const images = noteImageFiles(files);
    setImageError(
      images.length < files.length ? 'Only picture files (PNG, JPEG, WebP, GIF, AVIF, BMP, SVG) can be added.' : null,
    );
    if (images.length === 0) return;
    setAddingImages((count) => count + 1);
    try {
      const markdown: string[] = [];
      for (const file of images) markdown.push(await onAddImage(file));
      const text = markdown.join('\n');
      const textarea = textareaRef.current;
      if (textarea) {
        replaceText(textarea, textarea.selectionStart, textarea.selectionEnd, text);
      } else {
        const current = valueRef.current;
        onChange(current === '' || current.endsWith('\n') ? current + text : `${current}\n${text}`);
      }
    } catch (error) {
      console.error('Couldn’t add the image', error);
      recordError(error, 'adding an image to a note');
      setImageError('Couldn’t add the image. Try again, or try another file.');
    } finally {
      setAddingImages((count) => count - 1);
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(event.clipboardData.files);
    // Text copied from some programs (a word processor, a spreadsheet) comes with a picture of it too.
    if (files.length === 0 || event.clipboardData.types.includes('text/plain')) return;
    event.preventDefault();
    void addImages(files);
  }

  function handleDragOver(event: DragEvent<HTMLTextAreaElement>) {
    if (hasFiles(event.dataTransfer)) event.preventDefault();
  }

  function handleDrop(event: DragEvent<HTMLTextAreaElement>) {
    const files = Array.from(event.dataTransfer.files);
    if (files.length === 0) return;
    // Otherwise the browser would open the file in place of the app.
    event.preventDefault();
    textareaRef.current?.focus();
    void addImages(files);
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
    <div className="body-editor" data-tour="body">
      <textarea
        ref={textareaRef}
        id={id}
        className="body-textarea"
        value={value}
        placeholder="We use markdown formatting here. Type [[ to link a note or map."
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
        onPaste={handlePaste}
        onDragOver={handleDragOver}
        onDrop={handleDrop}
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
      <div className="body-editor-tools">
        <button type="button" className="small-button" onClick={() => fileInputRef.current?.click()}>
          Add image
        </button>
        <input
          ref={fileInputRef}
          type="file"
          accept={IMAGE_ACCEPT}
          multiple
          hidden
          onChange={(event) => {
            const files = Array.from(event.target.files ?? []);
            event.target.value = ''; // so choosing the same file again still counts
            void addImages(files);
          }}
        />
        <span
          className={imageError && addingImages === 0 ? 'body-editor-hint body-editor-error' : 'body-editor-hint'}
          role="status"
        >
          {addingImages > 0 ? 'Adding image…' : (imageError ?? 'Or paste or drop a picture into the text.')}
        </span>
      </div>
    </div>
  );
}

export type BodyMode = 'write' | 'preview';

interface BodyModeTabsProps {
  mode: BodyMode;
  onChange: (mode: BodyMode) => void;
  /** The body textarea's id, to put the caret back in it on returning to Write. */
  textareaId: string;
}

/**
 * The Write / Preview tabs. The "Write / Preview" shortcut (Ctrl+E unless
 * changed in Settings) switches too, even while typing in the body. Going back
 * to Write puts the caret where it was; going to Preview focuses its tab, so
 * focus isn't lost along with the textarea.
 */
export function BodyModeTabs({ mode, onChange, textareaId }: BodyModeTabsProps) {
  const keys = useSettings().shortcuts.togglePreview;
  const tabRefs = useRef<Partial<Record<BodyMode, HTMLButtonElement | null>>>({});
  // Where the caret was when Write was left, and whether to move focus after the next switch.
  const savedSelection = useRef<{ start: number; end: number } | null>(null);
  const moveFocus = useRef(false);

  function switchTo(next: BodyMode) {
    if (next === mode) return;
    const textarea = document.getElementById(textareaId);
    if (textarea instanceof HTMLTextAreaElement) {
      savedSelection.current = { start: textarea.selectionStart, end: textarea.selectionEnd };
    }
    moveFocus.current = true;
    onChange(next);
  }

  // Runs once the new view is in the page.
  useLayoutEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    if (mode === 'preview') {
      tabRefs.current.preview?.focus();
      return;
    }
    const textarea = document.getElementById(textareaId);
    if (!(textarea instanceof HTMLTextAreaElement)) return;
    textarea.focus();
    const length = textarea.value.length;
    const { start, end } = savedSelection.current ?? { start: length, end: length };
    textarea.setSelectionRange(Math.min(start, length), Math.min(end, length));
  }, [mode, textareaId]);

  // The latest switchTo and mode, so the listener isn't re-attached on every render.
  const latest = useRef({ switchTo, mode });
  useEffect(() => {
    latest.current = { switchTo, mode };
  });

  useEffect(() => {
    function handleKeyDown(event: globalThis.KeyboardEvent) {
      // It has Ctrl or Alt (or it wouldn't count while typing), so it never types a character.
      if (event.defaultPrevented || !matchesShortcut(event, keys, true)) return;
      // Not under an open dialog, such as the search palette.
      if (document.querySelector('dialog[open]')) return;
      event.preventDefault();
      latest.current.switchTo(latest.current.mode === 'write' ? 'preview' : 'write');
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [keys]);

  const keyText = formatBindings(keys);
  return (
    <div className="tabs" role="tablist" aria-label="Body view">
      {(['write', 'preview'] as const).map((tab) => (
        <button
          key={tab}
          ref={(element) => {
            tabRefs.current[tab] = element;
          }}
          type="button"
          role="tab"
          aria-selected={mode === tab}
          title={keyText ? `${keyText} switches between Write and Preview` : undefined}
          onClick={() => switchTo(tab)}
        >
          {tab === 'write' ? 'Write' : 'Preview'}
        </button>
      ))}
    </div>
  );
}
