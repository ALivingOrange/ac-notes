import { describe, expect, it, vi } from 'vitest';
import { estimateUsage, formatBytes, requestPersistence, type StorageApi } from './storage';

function fakeStorage(alreadyPersisted: boolean, granted: boolean): StorageApi {
  return {
    persisted: vi.fn(async () => alreadyPersisted),
    persist: vi.fn(async () => granted),
    estimate: vi.fn(async () => ({ usage: 2048, quota: 10_000_000 })),
  };
}

describe('storage', () => {
  it('asks for persistent storage only when the site does not have it yet', async () => {
    const granted = fakeStorage(false, true);
    expect(await requestPersistence(granted)).toBe('persisted');
    expect(granted.persist).toHaveBeenCalledOnce();

    const already = fakeStorage(true, false);
    expect(await requestPersistence(already)).toBe('persisted');
    expect(already.persist).not.toHaveBeenCalled();

    expect(await requestPersistence(fakeStorage(false, false))).toBe('denied');
    expect(await requestPersistence(undefined)).toBe('unsupported');
  });

  it('reports usage and quota when the browser can estimate them', async () => {
    expect(await estimateUsage(fakeStorage(true, true))).toEqual({ usage: 2048, quota: 10_000_000 });
    expect(await estimateUsage(undefined)).toBeUndefined();
  });

  it('formats byte counts for people', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(1000)).toBe('1000 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(1024 * 1024)).toBe('1 MB');
    expect(formatBytes(12 * 1024 * 1024 + 300_000)).toBe('12 MB');
    expect(formatBytes(3.25 * 1024 ** 3)).toBe('3.3 GB');
  });
});
