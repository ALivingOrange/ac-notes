import { describe, expect, it, vi } from 'vitest';
import { createImageCache } from './imageCache';

/** A cache of strings ("image:<key>") whose loads finish when the test says so. */
function setup(maxIdle = 2, missing: string[] = []) {
  const load = vi.fn((key: string) => Promise.resolve(missing.includes(key) ? null : `image:${key}`));
  const dispose = vi.fn();
  return { cache: createImageCache(load, dispose, maxIdle), load, dispose };
}

/** Lets pending promise callbacks run. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('createImageCache', () => {
  it('loads once and shares the result between users', async () => {
    const { cache, load } = setup();
    expect(cache.peek('a')).toBeUndefined();
    await expect(cache.acquire('a')).resolves.toBe('image:a');
    await expect(cache.acquire('a')).resolves.toBe('image:a');
    expect(cache.peek('a')).toBe('image:a');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('keeps released images until too many are unused, oldest first', async () => {
    const { cache, dispose } = setup(2);
    for (const key of ['a', 'b', 'c']) {
      await cache.acquire(key);
      cache.release(key);
    }
    await settle();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledWith('image:a');
    expect(cache.peek('a')).toBeUndefined();
    expect(cache.peek('b')).toBe('image:b');
    expect(cache.peek('c')).toBe('image:c');
  });

  it('never disposes of an image that is in use', async () => {
    const { cache, dispose } = setup(0);
    await cache.acquire('a');
    await cache.acquire('a');
    cache.release('a');
    await settle();
    expect(dispose).not.toHaveBeenCalled();
    cache.release('a');
    await settle();
    expect(dispose).toHaveBeenCalledWith('image:a');
  });

  it('using an unused image again makes it the most recently used', async () => {
    const { cache, dispose } = setup(2);
    for (const key of ['a', 'b']) {
      await cache.acquire(key);
      cache.release(key);
    }
    await cache.acquire('a');
    cache.release('a');
    await cache.acquire('c');
    cache.release('c');
    await settle();
    expect(dispose).toHaveBeenCalledWith('image:b');
    expect(cache.peek('a')).toBe('image:a');
  });

  it('preload fills the cache without keeping the image in use', async () => {
    const { cache, dispose } = setup(0);
    const preloaded = cache.preload('a');
    await preloaded;
    await settle();
    // With no room for unused images, it was disposed of as soon as it loaded.
    expect(dispose).toHaveBeenCalledWith('image:a');

    const roomy = setup(1);
    await roomy.cache.preload('a');
    expect(roomy.cache.peek('a')).toBe('image:a');
  });

  it('does not keep a missing image, so it is looked up again next time', async () => {
    const { cache, load } = setup(2, ['gone']);
    await expect(cache.acquire('gone')).resolves.toBeNull();
    cache.release('gone');
    expect(cache.peek('gone')).toBeUndefined();
    await cache.acquire('gone');
    expect(load).toHaveBeenCalledTimes(2);
  });
});
