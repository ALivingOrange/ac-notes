// Helpers for component tests, which run in jsdom (each such file starts with
// `// @vitest-environment jsdom`). The database is fake-indexeddb, emptied
// before every test (setup.ts), so tests fill it with the repository functions.

import { cleanup, render, type RenderResult } from '@testing-library/react';
import userEvent, { type UserEvent } from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { afterEach } from 'vitest';
import App from '../App';
import { OPEN_CAMPAIGN_KEY, preferenceStorageKey } from '../lib/preferences';

// What jsdom leaves out and the app touches. None of it matters to the tests.
window.matchMedia ??= (query: string) =>
  ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    addListener: () => undefined,
    removeListener: () => undefined,
    dispatchEvent: () => false,
  }) as MediaQueryList;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
URL.createObjectURL ??= () => 'blob:test';
URL.revokeObjectURL ??= () => undefined;
Element.prototype.scrollIntoView ??= () => undefined;
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true;
};
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false;
};

afterEach(() => {
  cleanup();
  localStorage.clear();
  window.location.hash = '';
});

/** How long tests wait for an autosave: the 500 ms debounce, plus the write and the live queries. */
export const SAVE_TIMEOUT = { timeout: 3000 };

/** Renders `element` with a user that types like a person (with real timers, so autosave's debounce runs). */
export function renderWithUser(element: ReactElement): RenderResult & { user: UserEvent } {
  const user = userEvent.setup();
  return { user, ...render(element) };
}

/** Renders the whole app with `campaignId` open, at `hash` (e.g. `#/note/<id>`). Tutorial pop-ups are off. */
export function renderApp(campaignId: string, hash = '#/'): RenderResult & { user: UserEvent } {
  localStorage.setItem(preferenceStorageKey('tutorial'), JSON.stringify({ introDone: true, seen: [], off: true }));
  localStorage.setItem(preferenceStorageKey(OPEN_CAMPAIGN_KEY), campaignId);
  window.location.hash = hash;
  return renderWithUser(<App />);
}

/** Goes to another page, as clicking a link would. */
export function goTo(hash: string): void {
  window.location.hash = hash;
  window.dispatchEvent(new HashChangeEvent('hashchange'));
}
