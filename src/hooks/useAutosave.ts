import { useEffect, useRef, useState } from 'react';
import { createDebouncer, type Debouncer } from '../lib/debounce';
import { recordError } from '../lib/errorLog';

/** How long typing has to pause before an edit is saved (invariant 6). */
export const AUTOSAVE_DELAY_MS = 500;

/** What a save rejects with while saving is held (see `hold`). Nothing is lost: the edit stays pending. */
export class SaveHeldError extends Error {
  constructor() {
    super('This note was changed in another window, so nothing was saved. Choose which version to keep first.');
    this.name = 'SaveHeldError';
  }
}

export type SaveStatus = 'saved' | 'unsaved' | 'saving' | 'failed';

/** What `flush()` rejects with when the edit couldn't be saved. Its message is written for the user. */
export class SaveError extends Error {
  constructor(cause: unknown) {
    super('Your last edit couldn’t be saved, so that was stopped. Maybe try again.', { cause });
    this.name = 'SaveError';
  }
}

/**
 * Debounced autosave. Call `schedule(value)` after every edit. Pending edits
 * are also saved when the component unmounts (e.g. opening another note) and
 * when the tab is hidden or closed.
 *
 * Before an action that needs the edits stored, `await flush()`: it rejects
 * with a SaveError if they couldn't be saved. A failed edit is kept and tried
 * again on the next flush or edit. `await cancel()` drops unsaved edits and
 * waits for a save that is already running (e.g. before deleting).
 *
 * `hold(true)` stops saving: edits stay pending (the status reads "unsaved") and
 * flushes reject with a SaveHeldError until `hold(false)`.
 */
export function useAutosave<T>(save: (value: T) => Promise<void>): {
  status: SaveStatus;
  schedule: (value: T) => void;
  flush: () => Promise<void>;
  cancel: () => Promise<void>;
  isPending: () => boolean;
  hold: (held: boolean) => void;
} {
  const [status, setStatus] = useState<SaveStatus>('saved');

  // Always call the latest `save`, which sees the latest props.
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });

  const heldRef = useRef(false);

  // eslint-disable-next-line react-hooks/refs -- saveRef is read when the debouncer fires, not during render
  const [debouncer] = useState(() => {
    const created: Debouncer<T> = createDebouncer(async (value: T) => {
      if (heldRef.current) {
        setStatus('unsaved');
        throw new SaveHeldError();
      }
      setStatus('saving');
      try {
        await saveRef.current(value);
        setStatus(created.isPending() ? 'unsaved' : 'saved');
      } catch (error) {
        console.error('Autosave failed', error);
        recordError(error, 'autosave');
        setStatus('failed');
        throw new SaveError(error);
      }
    }, AUTOSAVE_DELAY_MS);
    return created;
  });

  useEffect(() => {
    // The status shows a failure here; there's no action to stop.
    const flushNow = () => void debouncer.flush().catch(() => undefined);
    const flushIfHidden = () => {
      if (document.visibilityState === 'hidden') flushNow();
    };
    window.addEventListener('pagehide', flushNow);
    document.addEventListener('visibilitychange', flushIfHidden);
    return () => {
      window.removeEventListener('pagehide', flushNow);
      document.removeEventListener('visibilitychange', flushIfHidden);
      flushNow();
    };
  }, [debouncer]);

  return {
    status,
    schedule: (value: T) => {
      setStatus('unsaved');
      debouncer.schedule(value);
    },
    flush: debouncer.flush,
    cancel: debouncer.cancel,
    isPending: debouncer.isPending,
    hold: (held: boolean) => {
      heldRef.current = held;
    },
  };
}
