// Keeps loaded map images around between pages, so opening a page whose map
// was just on screen (a note over its map, a map's parent drawn blurred, a
// map preloaded before zooming into it) draws it on the first frame instead
// of flashing an empty background while it loads again.
//
// Entries are counted by the components using them. Unused entries stay
// cached, up to `maxIdle`, and the least recently used are disposed of first.
// When a map's image is replaced, useMapImage asks for it under a new key,
// so an entry never goes stale; old ones, like a deleted map's, just age out.

interface Entry<T> {
  key: string;
  /** Resolves to the loaded value, or null when there is nothing to show. */
  promise: Promise<T | null>;
  /** Set once loading finished. */
  result?: T | null;
  users: number;
}

export interface ImageCache<T> {
  /** Starts using `key`, loading it if it isn't cached. Pair with `release`. */
  acquire(key: string): Promise<T | null>;
  release(key: string): void;
  /** The loaded value if it is cached and done loading, else undefined. */
  peek(key: string): T | null | undefined;
  /** Loads `key` into the cache without using it. */
  preload(key: string): Promise<void>;
}

export function createImageCache<T>(
  load: (key: string) => Promise<T | null>,
  dispose: (value: T) => void,
  maxIdle: number,
): ImageCache<T> {
  const entries = new Map<string, Entry<T>>();
  /** Keys of unused entries, least recently used first. */
  const idle: string[] = [];

  function removeIdle(key: string) {
    const index = idle.indexOf(key);
    if (index !== -1) idle.splice(index, 1);
  }

  function evict(entry: Entry<T>) {
    if (entries.get(entry.key) !== entry) return; // already gone
    entries.delete(entry.key);
    removeIdle(entry.key);
    void entry.promise.then((value) => {
      if (value !== null) dispose(value);
    });
  }

  function acquire(key: string): Promise<T | null> {
    let entry = entries.get(key);
    if (!entry) {
      const created: Entry<T> = { key, users: 0, promise: Promise.resolve(null) };
      created.promise = load(key).then(
        (value) => {
          created.result = value;
          // Nothing to show is not worth keeping: the image might turn up later (an import).
          if (value === null && created.users === 0) evict(created);
          return value;
        },
        () => {
          created.result = null;
          if (created.users === 0) evict(created);
          return null;
        },
      );
      entry = created;
      entries.set(key, entry);
    }
    entry.users += 1;
    removeIdle(key);
    return entry.promise;
  }

  function release(key: string) {
    const entry = entries.get(key);
    if (!entry || entry.users === 0) return;
    entry.users -= 1;
    if (entry.users > 0) return;
    if (entry.result === null) {
      evict(entry);
      return;
    }
    idle.push(key);
    while (idle.length > maxIdle) {
      const oldestKey = idle.shift();
      const oldest = oldestKey === undefined ? undefined : entries.get(oldestKey);
      if (oldest) evict(oldest);
    }
  }

  return {
    acquire,
    release,
    peek: (key) => entries.get(key)?.result,
    preload: async (key) => {
      const promise = acquire(key);
      release(key);
      await promise;
    },
  };
}
