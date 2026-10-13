import { useEffect, useRef, useState } from 'react';
import { createDebouncer, type Debouncer } from '../lib/debounce';

/** How long typing has to pause before an edit is saved (invariant 6). */
export const AUTOSAVE_DELAY_MS = 500;

export type SaveStatus = 'saved' | 'unsaved' | 'saving' | 'failed';

/**
 * Debounced autosave. Call `schedule(value)` after every edit. Pending edits
 * are also saved when the component unmounts (e.g. opening another note) and
 * when the tab is hidden or closed.
 */
export function useAutosave<T>(save: (value: T) => Promise<void>): {
  status: SaveStatus;
  schedule: (value: T) => void;
  flush: () => Promise<void>;
  cancel: () => void;
} {
  const [status, setStatus] = useState<SaveStatus>('saved');

  // Always call the latest `save`, which sees the latest props.
  const saveRef = useRef(save);
  useEffect(() => {
    saveRef.current = save;
  });

  const [debouncer] = useState(() => {
    const created: Debouncer<T> = createDebouncer(async (value: T) => {
      setStatus('saving');
      try {
        await saveRef.current(value);
        setStatus(created.isPending() ? 'unsaved' : 'saved');
      } catch (error) {
        console.error('Autosave failed', error);
        setStatus('failed');
      }
    }, AUTOSAVE_DELAY_MS);
    return created;
  });

  useEffect(() => {
    const flushNow = () => void debouncer.flush();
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
  };
}
