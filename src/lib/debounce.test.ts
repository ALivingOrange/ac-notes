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
    autosave.cancel();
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
    await vi.advanceTimersByTimeAsync(200);
    await Promise.all([firstFlush, secondFlush]);

    expect(events).toEqual(['start a', 'end a', 'start b', 'end b']);
  });
});
