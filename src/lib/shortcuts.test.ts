import { describe, expect, it } from 'vitest';
import {
  bindingFromEvent,
  bindingProblem,
  DEFAULT_SHORTCUTS,
  formatBinding,
  formatBindings,
  matchesShortcut,
  readShortcutSettings,
  type KeyEventLike,
} from './shortcuts';

function press(code: string, modifiers: Partial<Omit<KeyEventLike, 'code'>> = {}): KeyEventLike {
  return { code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...modifiers };
}

describe('shortcuts', () => {
  it('matches the default shortcuts, treating Cmd like Ctrl', () => {
    expect(matchesShortcut(press('KeyN', { ctrlKey: true }), DEFAULT_SHORTCUTS.newNote, false)).toBe(true);
    expect(matchesShortcut(press('KeyN', { metaKey: true }), DEFAULT_SHORTCUTS.newNote, false)).toBe(true);
    expect(matchesShortcut(press('KeyN', { altKey: true }), DEFAULT_SHORTCUTS.newNote, false)).toBe(true);
    expect(matchesShortcut(press('KeyK', { ctrlKey: true }), DEFAULT_SHORTCUTS.search, false)).toBe(true);
    expect(matchesShortcut(press('Escape'), DEFAULT_SHORTCUTS.close, false)).toBe(true);
  });

  it('needs the exact modifiers', () => {
    expect(matchesShortcut(press('KeyN'), DEFAULT_SHORTCUTS.newNote, false)).toBe(false);
    expect(matchesShortcut(press('KeyN', { ctrlKey: true, shiftKey: true }), DEFAULT_SHORTCUTS.newNote, false)).toBe(
      false,
    );
    expect(matchesShortcut(press('KeyN', { ctrlKey: true, altKey: true }), DEFAULT_SHORTCUTS.newNote, false)).toBe(
      false,
    );
  });

  it('ignores shortcuts without Ctrl or Alt while typing', () => {
    const plainN = [{ code: 'KeyN', ctrl: false, alt: false, shift: false }];
    expect(matchesShortcut(press('KeyN'), plainN, false)).toBe(true);
    expect(matchesShortcut(press('KeyN'), plainN, true)).toBe(false);
    expect(matchesShortcut(press('KeyN', { ctrlKey: true }), DEFAULT_SHORTCUTS.newNote, true)).toBe(true);
  });

  it('makes no binding from a modifier alone', () => {
    expect(bindingFromEvent(press('ControlLeft', { ctrlKey: true }))).toBeUndefined();
    expect(bindingFromEvent(press('ShiftRight', { shiftKey: true }))).toBeUndefined();
    expect(bindingFromEvent(press('KeyJ', { metaKey: true, shiftKey: true }))).toEqual({
      code: 'KeyJ',
      ctrl: true,
      alt: false,
      shift: true,
    });
  });

  it('names keys the way they are printed', () => {
    expect(formatBinding({ code: 'KeyK', ctrl: true, alt: true, shift: true })).toBe('Ctrl+Alt+Shift+K');
    expect(formatBinding({ code: 'Digit1', ctrl: false, alt: true, shift: false })).toBe('Alt+1');
    expect(formatBinding({ code: 'Escape', ctrl: false, alt: false, shift: false })).toBe('Esc');
    expect(formatBinding({ code: 'Slash', ctrl: true, alt: false, shift: false })).toBe('Ctrl+/');
    expect(formatBinding({ code: 'F2', ctrl: false, alt: false, shift: false })).toBe('F2');
    expect(formatBindings(DEFAULT_SHORTCUTS.newNote)).toBe('Alt+N (or Ctrl+N)');
    expect(formatBindings([])).toBe('');
  });

  it('refuses a binding another action already has, and plain navigation keys', () => {
    const ctrlK = { code: 'KeyK', ctrl: true, alt: false, shift: false };
    expect(bindingProblem(DEFAULT_SHORTCUTS, 'newNote', ctrlK)).toBe(
      'Ctrl+K is already the shortcut for “Search notes”.',
    );
    expect(bindingProblem(DEFAULT_SHORTCUTS, 'search', ctrlK)).toBe('Ctrl+K is already a shortcut for this.');
    expect(
      bindingProblem(DEFAULT_SHORTCUTS, 'search', { code: 'Enter', ctrl: false, alt: false, shift: false }),
    ).toMatch(/move around the page/);
    expect(bindingProblem(DEFAULT_SHORTCUTS, 'search', { code: 'Enter', ctrl: true, alt: false, shift: false })).toBe(
      undefined,
    );
    expect(bindingProblem(DEFAULT_SHORTCUTS, 'search', { code: 'Slash', ctrl: false, alt: false, shift: false })).toBe(
      undefined,
    );
  });

  it('reads stored settings, keeping the defaults for anything missing or unreadable', () => {
    expect(readShortcutSettings(undefined)).toEqual(DEFAULT_SHORTCUTS);
    expect(readShortcutSettings('nonsense')).toEqual(DEFAULT_SHORTCUTS);
    const stored = {
      newNote: [],
      search: [{ code: 'KeyP', ctrl: true, alt: false, shift: true, extra: 'dropped' }],
      close: [{ code: 'Escape', ctrl: 'no' }],
    };
    expect(readShortcutSettings(stored)).toEqual({
      newNote: [],
      search: [{ code: 'KeyP', ctrl: true, alt: false, shift: true }],
      close: DEFAULT_SHORTCUTS.close,
      togglePreview: DEFAULT_SHORTCUTS.togglePreview,
    });
  });

  it('toggles Write/Preview with Ctrl+E, even while typing in the body', () => {
    const ctrlE = press('KeyE', { ctrlKey: true });
    expect(matchesShortcut(ctrlE, DEFAULT_SHORTCUTS.togglePreview, true)).toBe(true);
    expect(matchesShortcut(press('KeyE', { metaKey: true }), DEFAULT_SHORTCUTS.togglePreview, true)).toBe(true);
    expect(matchesShortcut(press('KeyE'), DEFAULT_SHORTCUTS.togglePreview, true)).toBe(false);
    expect(formatBindings(DEFAULT_SHORTCUTS.togglePreview)).toBe('Ctrl+E');
    expect(bindingProblem(DEFAULT_SHORTCUTS, 'search', { code: 'KeyE', ctrl: true, alt: false, shift: false })).toBe(
      'Ctrl+E is already the shortcut for “Write / Preview”.',
    );
  });

  it('gives every action its own default keys', () => {
    const all = Object.values(DEFAULT_SHORTCUTS).flat();
    const unique = new Set(all.map((key) => formatBinding(key)));
    expect(unique.size).toBe(all.length);
  });

  it('keeps the toggle default for settings stored before it existed', () => {
    const older = { newNote: [], search: [], close: [] };
    expect(readShortcutSettings(older).togglePreview).toEqual(DEFAULT_SHORTCUTS.togglePreview);
  });

  it('reads the close shortcut from its old name', () => {
    const altQ = { code: 'KeyQ', ctrl: false, alt: true, shift: false };
    expect(readShortcutSettings({ zoomOut: [altQ] }).close).toEqual([altQ]);
    expect(readShortcutSettings({ zoomOut: [altQ], close: [] }).close).toEqual([]);
  });
});
