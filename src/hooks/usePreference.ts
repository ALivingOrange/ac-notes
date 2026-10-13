import { useState } from 'react';
import { loadPreference, savePreference } from '../lib/preferences';

/**
 * State that is remembered across visits. Stored values that `isValid`
 * rejects (e.g. from an older version) fall back to `fallback`.
 */
export function usePreference<T extends string>(
  key: string,
  fallback: T,
  isValid: (value: string) => value is T,
): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    const stored = loadPreference(key);
    return stored !== undefined && isValid(stored) ? stored : fallback;
  });
  function update(next: T) {
    savePreference(key, next);
    setValue(next);
  }
  return [value, update];
}
