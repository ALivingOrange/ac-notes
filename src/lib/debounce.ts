// A debouncer for autosave: waits until edits pause, then saves the latest value.
// Saves run one at a time, in order, so an older save can never land after a newer one.

export interface Debouncer<T> {
  /** Remember `value` and (re)start the countdown. */
  schedule(value: T): void;
  /** Save a pending value now. Resolves once every save so far has finished. */
  flush(): Promise<void>;
  /** Forget a pending value without saving it. */
  cancel(): void;
  isPending(): boolean;
}

export function createDebouncer<T>(run: (value: T) => Promise<void>, delayMs: number): Debouncer<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let pending: { value: T } | undefined;
  let queue: Promise<void> = Promise.resolve();

  function stopTimer() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  }

  function startSave(): Promise<void> {
    stopTimer();
    if (pending) {
      const { value } = pending;
      pending = undefined;
      // `run` reports its own errors; the queue keeps going either way.
      queue = queue.then(() => run(value)).catch(() => undefined);
    }
    return queue;
  }

  return {
    schedule(value) {
      pending = { value };
      stopTimer();
      timer = setTimeout(() => void startSave(), delayMs);
    },
    flush: startSave,
    cancel() {
      stopTimer();
      pending = undefined;
    },
    isPending: () => pending !== undefined,
  };
}
