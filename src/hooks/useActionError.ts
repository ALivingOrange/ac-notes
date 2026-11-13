import { useCallback, useState } from 'react';
import { recordError } from '../lib/errorLog';

/** Errors whose messages are written for the user. (Checked by name, so lazily loaded classes need not be imported.) */
const EXPLAINED_ERRORS = ['SaveError', 'SaveHeldError'];

/** The text shown for an action that failed. */
export function describeActionError(error: unknown): string {
  if (error instanceof Error && EXPLAINED_ERRORS.includes(error.name)) return error.message;
  console.error(error);
  recordError(error, 'action');
  return 'Something went wrong, so that didn’t finish. Maybe try again.';
}

/**
 * Runs an action from a click or keypress (one that doesn't wait for it) and
 * keeps its error to show, instead of leaving it in the console. Show `error`
 * with ActionErrorText. Running another action clears it.
 */
export function useActionError(): { error: string | undefined; run: (action: () => Promise<unknown>) => void } {
  const [error, setError] = useState<string>();
  const run = useCallback((action: () => Promise<unknown>) => {
    setError(undefined);
    action().catch((caught: unknown) => setError(describeActionError(caught)));
  }, []);
  return { error, run };
}
