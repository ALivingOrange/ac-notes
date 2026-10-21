import { describe, expect, it } from 'vitest';
import { readSettings } from './settings';
import { DEFAULT_SHORTCUTS } from './shortcuts';

describe('settings', () => {
  it('falls back to the defaults when nothing or something unreadable is stored', () => {
    expect(readSettings(undefined)).toEqual({ shortcuts: DEFAULT_SHORTCUTS });
    expect(readSettings('{not json')).toEqual({ shortcuts: DEFAULT_SHORTCUTS });
    expect(readSettings('null')).toEqual({ shortcuts: DEFAULT_SHORTCUTS });
  });

  it('round-trips through JSON', () => {
    const settings = { shortcuts: { ...DEFAULT_SHORTCUTS, search: [] } };
    expect(readSettings(JSON.stringify(settings))).toEqual(settings);
  });
});
