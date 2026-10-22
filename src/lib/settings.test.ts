import { describe, expect, it } from 'vitest';
import { DEFAULT_MAP_SETTINGS, readSettings } from './settings';
import { DEFAULT_SHORTCUTS } from './shortcuts';

const DEFAULTS = { shortcuts: DEFAULT_SHORTCUTS, maps: DEFAULT_MAP_SETTINGS };

describe('settings', () => {
  it('falls back to the defaults when nothing or something unreadable is stored', () => {
    expect(readSettings(undefined)).toEqual(DEFAULTS);
    expect(readSettings('{not json')).toEqual(DEFAULTS);
    expect(readSettings('null')).toEqual(DEFAULTS);
    expect(readSettings('{"maps":{"scrollNavigation":"no"}}')).toEqual(DEFAULTS);
  });

  it('reads settings stored before a section existed', () => {
    const shortcuts = { ...DEFAULT_SHORTCUTS, search: [] };
    expect(readSettings(JSON.stringify({ shortcuts }))).toEqual({ ...DEFAULTS, shortcuts });
  });

  it('round-trips through JSON', () => {
    const settings = { shortcuts: { ...DEFAULT_SHORTCUTS, search: [] }, maps: { scrollNavigation: false } };
    expect(readSettings(JSON.stringify(settings))).toEqual(settings);
  });
});
