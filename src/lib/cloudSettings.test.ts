import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  lastBackupTime,
  lastExportTime,
  latestBackupTime,
  saveBackupTime,
  saveExportTime,
  saveSession,
  subscribeToBackupTimes,
  type CloudSession,
} from './cloudSettings';
import { preferenceStorageKey } from './preferences';

/** localStorage (Node has none). */
function memoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
}

const SESSION: CloudSession = {
  token: 'token',
  username: 'dm',
  emailVerified: true,
  backupState: 'ready',
  backupsDeleteAt: null,
  oldBackupsDeleteAt: null,
  storageGranted: true,
};

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('backup and export times', () => {
  it('keeps one time of each kind per campaign', () => {
    saveBackupTime('a', '2026-11-01T10:00:00.000Z');
    saveExportTime('a', '2026-11-03T10:00:00.000Z');
    saveExportTime('b', '2026-11-02T10:00:00.000Z');
    expect(lastBackupTime('a')).toBe('2026-11-01T10:00:00.000Z');
    expect(lastExportTime('a')).toBe('2026-11-03T10:00:00.000Z');
    expect(lastBackupTime('b')).toBeUndefined();
    expect(lastExportTime('c')).toBeUndefined();
  });

  it('gives the latest of the two', () => {
    expect(latestBackupTime('a')).toBeUndefined();
    saveExportTime('a', '2026-11-03T10:00:00.000Z');
    expect(latestBackupTime('a')).toBe('2026-11-03T10:00:00.000Z');
    saveBackupTime('a', '2026-11-05T10:00:00.000Z');
    expect(latestBackupTime('a')).toBe('2026-11-05T10:00:00.000Z');
    saveExportTime('a', '2026-11-06T10:00:00.000Z');
    expect(latestBackupTime('a')).toBe('2026-11-06T10:00:00.000Z');
  });

  it('forgets online backup times on logging out, but not export times', () => {
    saveSession(SESSION);
    saveBackupTime('a', '2026-11-05T10:00:00.000Z');
    saveExportTime('a', '2026-11-03T10:00:00.000Z');
    saveSession(undefined);
    expect(lastBackupTime('a')).toBeUndefined();
    expect(latestBackupTime('a')).toBe('2026-11-03T10:00:00.000Z');
  });

  it('ignores stored times that aren’t readable', () => {
    localStorage.setItem(preferenceStorageKey('exportTimes'), '[not json');
    expect(lastExportTime('a')).toBeUndefined();
    localStorage.setItem(preferenceStorageKey('exportTimes'), JSON.stringify({ a: 42 }));
    expect(latestBackupTime('a')).toBeUndefined();
  });

  it('tells listeners about each change', () => {
    const listener = vi.fn();
    const stop = subscribeToBackupTimes(listener);
    saveExportTime('a', '2026-11-03T10:00:00.000Z');
    saveBackupTime('a', '2026-11-05T10:00:00.000Z');
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    saveExportTime('a', '2026-11-06T10:00:00.000Z');
    expect(listener).toHaveBeenCalledTimes(2);
  });
});
