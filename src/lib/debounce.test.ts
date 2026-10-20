import { afterEach, describe, expect, it, vi } from 'vitest';
import { createDebouncer } from './debounce';

describe('createDebouncer (autosave timing)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('saves only the latest value, once edits pause for the delay', async () => {
    vi.useFakeTimers();
    const saved: string[] = [];
    const autosave = createDebouncer(async (value: string) => void saved.push(value), 500);

    autosave.schedule('V');
    await vi.advanceTimersByTimeAsync(300);
    autosave.schedule('Vo');
    await vi.advanceTimersByTimeAsync(300);
    autosave.schedule('Volo');
    expect(saved).toEqual([]);

    await vi.advanceTimersByTimeAsync(499);
    expect(saved).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(saved).toEqual(['Volo']);
    expect(autosave.isPending()).toBe(false);
  });

  it('flush saves right away, and cancel drops the pending value', async () => {
    vi.useFakeTimers();
    const saved: string[] = [];
    const autosave = createDebouncer(async (value: string) => void saved.push(value), 500);

    autosave.schedule('first');
    await autosave.flush();
    expect(saved).toEqual(['first']);

    autosave.schedule('second');
    void autosave.cancel();
    await vi.advanceTimersByTimeAsync(1000);
    await autosave.flush();
    expect(saved).toEqual(['first']);
  });

  it('runs saves one after another, even when a save is slow or fails', async () => {
    vi.useFakeTimers();
    const events: string[] = [];
    const autosave = createDebouncer(async (value: string) => {
      events.push(`start ${value}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
      events.push(`end ${value}`);
      if (value === 'a') throw new Error('disk full');
    }, 500);

    autosave.schedule('a');
    const firstFlush = autosave.flush();
    autosave.schedule('b');
    const secondFlush = autosave.flush();
    const firstResult = expect(firstFlush).rejects.toThrow('disk full');
    await vi.advanceTimersByTimeAsync(200);
    await firstResult;
    await secondFlush;

    expect(events).toEqual(['start a', 'end a', 'start b', 'end b']);
    // 'b' replaced 'a', so 'a' isn't retried.
    expect(autosave.isPending()).toBe(false);
  });

  it('flush reports a failed save, and a later save still runs', async () => {
    const saved: string[] = [];
    const autosave = createDebouncer(async (value: string) => {
      if (value === 'bad') throw new Error('disk full');
      saved.push(value);
    }, 500);

    autosave.schedule('bad');
    await expect(autosave.flush()).rejects.toThrow('disk full');

    autosave.schedule('good');
    await expect(autosave.flush()).resolves.toBeUndefined();
    expect(saved).toEqual(['good']);
  });

  it('keeps a failed value pending and saves it on the next flush', async () => {
    let failNext = true;
    const saved: string[] = [];
    const autosave = createDebouncer(async (value: string) => {
      if (failNext) {
        failNext = false;
        throw new Error('disk full');
      }
      saved.push(value);
    }, 500);

    autosave.schedule('Volo');
    await expect(autosave.flush()).rejects.toThrow('disk full');
    expect(autosave.isPending()).toBe(true);

    await autosave.flush();
    expect(saved).toEqual(['Volo']);
    expect(autosave.isPending()).toBe(false);
  });

  it('flush reports a failed save that the timer started', async () => {
    vi.useFakeTimers();
    const autosave = createDebouncer(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
      throw new Error('disk full');
    }, 500);

    autosave.schedule('Volo');
    await vi.advanceTimersByTimeAsync(500); // the save starts
    const flushed = expect(autosave.flush()).rejects.toThrow('disk full');
    await vi.advanceTimersByTimeAsync(100);
    await flushed;
  });

  it('cancel waits for a running save, and drops its value even if it fails', async () => {
    vi.useFakeTimers();
    const autosave = createDebouncer(async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
      throw new Error('disk full');
    }, 500);

    autosave.schedule('Volo');
    const flushed = expect(autosave.flush()).rejects.toThrow('disk full');
    const cancelled = autosave.cancel();
    await vi.advanceTimersByTimeAsync(100);
    await flushed;
    await expect(cancelled).resolves.toBeUndefined();
    expect(autosave.isPending()).toBe(false);
    await expect(autosave.flush()).resolves.toBeUndefined();
  });
});
