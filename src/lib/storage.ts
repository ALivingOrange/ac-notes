// Persistent storage and storage usage. Browsers may clear a site's data
// (IndexedDB included) when the disk runs low, unless the site was granted
// persistent storage. The app asks for it on startup and warns if denied.

export type Persistence = 'persisted' | 'denied' | 'unsupported';

/** The parts of navigator.storage the app uses. Passed in by tests. */
export type StorageApi = Pick<StorageManager, 'persist' | 'persisted' | 'estimate'>;

function browserStorage(): StorageApi | undefined {
  // Old browsers, and pages that aren't served securely, have no navigator.storage.
  return typeof navigator === 'undefined' ? undefined : (navigator.storage as StorageApi | undefined);
}

/** Asks the browser to keep this site's data when disk space runs low, unless it already does. */
export async function requestPersistence(storage = browserStorage()): Promise<Persistence> {
  if (!storage?.persist || !storage.persisted) return 'unsupported';
  try {
    if (await storage.persisted()) return 'persisted';
    return (await storage.persist()) ? 'persisted' : 'denied';
  } catch {
    return 'unsupported';
  }
}

let startupRequest: Promise<Persistence> | undefined;

/** requestPersistence, run once per page load however many times it is called. */
export function requestPersistenceOnce(): Promise<Persistence> {
  startupRequest ??= requestPersistence();
  return startupRequest;
}

export interface StorageUsage {
  /** Bytes this site uses. */
  usage: number;
  /** Bytes the browser lets this site use. */
  quota: number;
}

export async function estimateUsage(storage = browserStorage()): Promise<StorageUsage | undefined> {
  if (!storage?.estimate) return undefined;
  try {
    const { usage, quota } = await storage.estimate();
    return usage === undefined || quota === undefined ? undefined : { usage, quota };
  } catch {
    return undefined;
  }
}

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'];

/** 0 → "0 B", 1536 → "1.5 KB", 12_582_912 → "12 MB". Small values keep one decimal. */
export function formatBytes(bytes: number): string {
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024;
    unit++;
  }
  const rounded = unit > 0 && value < 10 ? Number(value.toFixed(1)) : Math.round(value);
  return `${rounded} ${UNITS[unit]}`;
}
