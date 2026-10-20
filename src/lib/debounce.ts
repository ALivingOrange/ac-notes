// A debouncer for autosave: waits until edits pause, then saves the latest value.
// Saves run one at a time, in order, so an older save can never land after a newer one.

export interface Debouncer<T> {
  /** Remember `value` and (re)start the countdown. */
  schedule(value: T): void;
  /**
   * Save a pending value now. Resolves once every save so far has finished, and
   * rejects (with the save's error) if the latest one failed. A failed value
   * stays pending, so the next flush or edit tries it again.
   */
  flush(): Promise<void>;
  /** Forget a pending value without saving it. Resolves once a save that is already running has finished. */
  cancel(): Promise<void>;
  isPending(): boolean;
}

export function createDebouncer<T>(run: (value: T) => Promise<void>, delayMs: number): Debouncer<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: { value: T } | undefined;
  // Every save so far, chained in order. Never rejects, so one failure doesn't stop later saves.
  let queue: Promise<void> = Promise.resolve();
  // The newest save, which rejects if it failed. Flushing reports on it.
  let latest: Promise<void> = queue;

  function stopTimer() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  }

  function startSave(): Promise<void> {
    stopTimer();
    if (pending) {
      const { value } = pending;
      pending = undefined;
      const save = queue.then(() => run(value));
      latest = save;
      queue = save.catch(() => {
        // Keep the value for a retry, unless a newer edit or a cancel replaced it meanwhile.
        if (latest === save && !pending) pending = { value };
      });
    }
    return latest;
  }

  return {
    schedule(value) {
      pending = { value };
      stopTimer();
      timer = setTimeout(() => void startSave().catch(() => undefined), delayMs);
    },
    flush: startSave,
    cancel() {
      stopTimer();
      pending = undefined;
      latest = queue;
      return queue;
    },
    isPending: () => pending !== undefined,
  };
}
