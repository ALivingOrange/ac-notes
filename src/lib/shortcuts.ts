// App-wide keyboard shortcuts, which the user can change on the Settings page.
// Keys inside lists and dialogs (arrows, Enter, Esc to close, 1–7 to pick a
// template) work the same everywhere and aren't configurable.
//
// Kept free of the DOM so it can be tested in Node: events are anything with
// the KeyboardEvent fields used here.

export type ShortcutAction = 'newNote' | 'search' | 'close' | 'togglePreview';

export const SHORTCUT_ACTIONS: readonly ShortcutAction[] = ['newNote', 'search', 'close', 'togglePreview'];

export const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  newNote: 'New note',
  search: 'Search notes',
  close: 'Close current note',
  togglePreview: 'Write / Preview',
};

export const SHORTCUT_HINTS: Record<ShortcutAction, string> = {
  newNote: 'Opens the template picker.',
  search: 'Find a note by title, alias, or field value.',
  close: 'Also zooms out of a map.',
  togglePreview: 'Switches the open note between writing and the formatted view.',
};

/**
 * A key plus the modifiers held with it. `code` is KeyboardEvent.code, the
 * physical key, so shortcuts don't move with the keyboard layout. `ctrl` also
 * matches Cmd on a Mac.
 */
export interface KeyBinding {
  code: string;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
}

/** Every action's bindings; an action may have none. */
export type ShortcutSettings = Record<ShortcutAction, KeyBinding[]>;

export type KeyEventLike = Pick<KeyboardEvent, 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>;

function binding(code: string, modifiers: Partial<Omit<KeyBinding, 'code'>> = {}): KeyBinding {
  return { code, ctrl: false, alt: false, shift: false, ...modifiers };
}

export const DEFAULT_SHORTCUTS: ShortcutSettings = {
  // Alt+N works everywhere. Browser tabs usually keep Ctrl+N for "new window",
  // but an installed app gets it.
  newNote: [binding('KeyN', { alt: true }), binding('KeyN', { ctrl: true })],
  search: [binding('KeyK', { ctrl: true })],
  close: [binding('Escape')],
  // Browsers let a page take Ctrl+E (normally "focus the search bar"), and it works while typing in the body.
  togglePreview: [binding('KeyE', { ctrl: true })],
};

const MODIFIER_CODES = new Set([
  'ControlLeft',
  'ControlRight',
  'MetaLeft',
  'MetaRight',
  'AltLeft',
  'AltRight',
  'ShiftLeft',
  'ShiftRight',
  'CapsLock',
  'Fn',
  'OSLeft',
  'OSRight',
]);

/** Keys used to move around the page, so they can't be shortcuts without Ctrl or Alt. */
const NAVIGATION_CODES = new Set([
  'Tab',
  'Enter',
  'NumpadEnter',
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

/** The binding a key press makes, or undefined while only modifiers are held. */
export function bindingFromEvent(event: KeyEventLike): KeyBinding | undefined {
  if (event.code === '' || MODIFIER_CODES.has(event.code)) return undefined;
  return binding(event.code, { ctrl: event.ctrlKey || event.metaKey, alt: event.altKey, shift: event.shiftKey });
}

/** Whether the binding holds Ctrl or Alt, so it can't type a character. */
export function hasCommandModifier(key: KeyBinding): boolean {
  return key.ctrl || key.alt;
}

export function sameBinding(a: KeyBinding, b: KeyBinding): boolean {
  return a.code === b.code && a.ctrl === b.ctrl && a.alt === b.alt && a.shift === b.shift;
}

export function sameBindings(a: readonly KeyBinding[], b: readonly KeyBinding[]): boolean {
  return (
    a.length === b.length &&
    a.every((key, index) => {
      const other = b[index];
      return other !== undefined && sameBinding(key, other);
    })
  );
}

export function matchesBinding(event: KeyEventLike, key: KeyBinding): boolean {
  const pressed = bindingFromEvent(event);
  return pressed !== undefined && sameBinding(pressed, key);
}

/**
 * Whether the event triggers one of the bindings. While typing in a field,
 * only bindings with Ctrl or Alt count, so a plain-key shortcut still types.
 */
export function matchesShortcut(event: KeyEventLike, bindings: readonly KeyBinding[], typing: boolean): boolean {
  return bindings.some((key) => (!typing || hasCommandModifier(key)) && matchesBinding(event, key));
}

const KEY_NAMES: Record<string, string> = {
  Escape: 'Esc',
  Space: 'Space',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Enter: 'Enter',
  Tab: 'Tab',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`',
};

/** A key's name as printed on a US keyboard: "KeyK" → "K", "Digit1" → "1", "Escape" → "Esc". */
function keyName(code: string): string {
  const letterOrDigit = /^(?:Key|Digit)(.)$/.exec(code);
  if (letterOrDigit?.[1]) return letterOrDigit[1];
  const numpad = /^Numpad(.+)$/.exec(code);
  if (numpad?.[1]) return `Num ${numpad[1]}`;
  return KEY_NAMES[code] ?? code;
}

/** "Ctrl+Alt+Shift+K". */
export function formatBinding(key: KeyBinding): string {
  const parts = [key.ctrl && 'Ctrl', key.alt && 'Alt', key.shift && 'Shift', keyName(key.code)];
  return parts.filter((part) => part !== false).join('+');
}

/** "Alt+N (or Ctrl+N)", for tooltips; empty when there are no bindings. */
export function formatBindings(bindings: readonly KeyBinding[]): string {
  const [first, ...others] = bindings.map(formatBinding);
  if (first === undefined) return '';
  return others.length === 0 ? first : `${first} (or ${others.join(', ')})`;
}

/**
 * Why `key` can't be added to `action`, or undefined if it can. A binding is
 * refused (never moved) when another action already has it.
 */
export function bindingProblem(
  settings: ShortcutSettings,
  action: ShortcutAction,
  key: KeyBinding,
): string | undefined {
  if (!hasCommandModifier(key) && NAVIGATION_CODES.has(key.code)) {
    return `${formatBinding(key)} is used to move around the page. Hold Ctrl or Alt with it.`;
  }
  for (const other of SHORTCUT_ACTIONS) {
    if (!settings[other].some((existing) => sameBinding(existing, key))) continue;
    return other === action
      ? `${formatBinding(key)} is already a shortcut for this.`
      : `${formatBinding(key)} is already the shortcut for “${SHORTCUT_LABELS[other]}”.`;
  }
  return undefined;
}

function isBinding(value: unknown): value is KeyBinding {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.code === 'string' &&
    candidate.code !== '' &&
    typeof candidate.ctrl === 'boolean' &&
    typeof candidate.alt === 'boolean' &&
    typeof candidate.shift === 'boolean'
  );
}

/**
 * Shortcut settings from stored JSON. An action that is missing or doesn't
 * read as a list of bindings gets its defaults, so stored settings from an
 * older version still load. "Close" was called "zoomOut" before it also
 * closed notes.
 */
export function readShortcutSettings(value: unknown): ShortcutSettings {
  const stored = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const legacy: Partial<Record<ShortcutAction, unknown>> = { close: stored.zoomOut };
  const settings = { ...DEFAULT_SHORTCUTS };
  for (const action of SHORTCUT_ACTIONS) {
    const bindings = stored[action] ?? legacy[action];
    if (Array.isArray(bindings) && bindings.every(isBinding)) {
      settings[action] = bindings.map((key) => binding(key.code, { ctrl: key.ctrl, alt: key.alt, shift: key.shift }));
    }
  }
  return settings;
}
