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
    expect(readSettings('{"maps":{"scrollMode":"sideways"}}')).toEqual(DEFAULTS);
  });

  it('reads settings stored before a section or setting existed', () => {
    const shortcuts = { ...DEFAULT_SHORTCUTS, search: [] };
    expect(readSettings(JSON.stringify({ shortcuts }))).toEqual({ ...DEFAULTS, shortcuts });
    expect(readSettings('{"maps":{"scrollNavigation":false}}').maps).toEqual({
      scrollNavigation: false,
      scrollMode: 'zoom',
    });
  });

  it('round-trips through JSON', () => {
    const settings = {
      shortcuts: { ...DEFAULT_SHORTCUTS, search: [] },
      maps: { scrollNavigation: false, scrollMode: 'pan' as const },
    };
    expect(readSettings(JSON.stringify(settings))).toEqual(settings);
  });
});
