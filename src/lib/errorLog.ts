// The app's recent errors, kept in memory so a bug report can include them.
// Logging an error changes nothing on screen: most leave the app working, and
// only an error while rendering shows the crash screen (CrashBoundary).

import { parseRoute, type Route } from './routes';

export interface LoggedError {
  /** Where it was caught, e.g. "crash" or "autosave". */
  source: string;
  name: string;
  message: string;
  stack?: string;
  /** The kind of page that was open. Never its link, which can hold an id or a backup key. */
  page: Route['page'];
  /** How many times it has happened. */
  count: number;
}

const MAX_ERRORS = 5;
const MAX_MESSAGE_LENGTH = 500;
const MAX_STACK_LENGTH = 1500;

/** Oldest first. Replaced on every change, never mutated, so React can compare it (useSyncExternalStore). */
let errors: readonly LoggedError[] = [];
const listeners = new Set<() => void>();

/** Anything can be thrown, not just an Error. */
function describe(error: unknown): Pick<LoggedError, 'name' | 'message' | 'stack'> {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message.slice(0, MAX_MESSAGE_LENGTH),
      stack: error.stack?.slice(0, MAX_STACK_LENGTH),
    };
  }
  return { name: 'Thrown value', message: String(error).slice(0, MAX_MESSAGE_LENGTH) };
}

/** Adds an error to the log. A repeat counts up and becomes the newest, instead of pushing others out. */
export function recordError(error: unknown, source: string): void {
  const details = describe(error);
  const repeat = errors.find((logged) => logged.name === details.name && logged.message === details.message);
  const others = errors.filter((logged) => logged !== repeat);
  const page = parseRoute(globalThis.location?.hash ?? '').page;
  errors = [...others, { ...details, source, page, count: (repeat?.count ?? 0) + 1 }].slice(-MAX_ERRORS);
  for (const listener of listeners) listener();
}

export function recentErrors(): readonly LoggedError[] {
  return errors;
}

export function subscribeToErrors(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Empties the log (for tests). */
export function clearErrors(): void {
  errors = [];
}

/** Logs errors nothing caught, such as a failure in a click handler or a promise. */
export function installErrorLog(): void {
  window.addEventListener('error', (event) => recordError(event.error ?? event.message, 'uncaught'));
  window.addEventListener('unhandledrejection', (event) => recordError(event.reason, 'uncaught promise'));
}
