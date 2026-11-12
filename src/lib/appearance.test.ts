import { describe, expect, it } from 'vitest';
import {
  appearanceProperties,
  DEFAULT_APPEARANCE,
  FONT_CHOICES,
  hueName,
  matchingPresetId,
  parseStylePreset,
  readAppearance,
  STYLE_PRESETS,
  stylePresetJson,
} from './appearance';

describe('readAppearance', () => {
  it('gives the defaults for junk', () => {
    for (const junk of [undefined, null, 'x', 5, [], {}, { accentHue: 'red', font: 3, radius: NaN }]) {
      expect(readAppearance(junk)).toEqual(DEFAULT_APPEARANCE);
    }
  });

  it('clamps numbers into range and rounds them to the step', () => {
    const read = readAppearance({
      accentHue: 999,
      tintHue: -5,
      tintStrength: 12.4,
      textSize: 112,
      lineSpacing: 1.4500000001,
      radius: 99,
    });
    expect(read).toMatchObject({
      accentHue: 360,
      tintHue: 0,
      tintStrength: 12,
      textSize: 110,
      lineSpacing: 1.45,
      radius: 14,
    });
    expect(readAppearance({ lineSpacing: 5 }).lineSpacing).toBe(1.9);
    expect(readAppearance({ lineSpacing: 1.1 }).lineSpacing).toBe(1.3);
    expect(readAppearance({ accentHue: Infinity }).accentHue).toBe(DEFAULT_APPEARANCE.accentHue);
  });

  it('never lets text from a hostile file reach the page', () => {
    const read = readAppearance({
      font: 'x; background: url(http://evil)',
      colorMode: 'dark; x',
      accentHue: '1; background: red',
    });
    expect(read).toEqual(DEFAULT_APPEARANCE);
    const values = Object.values(appearanceProperties(read)).join('|');
    expect(values).not.toContain('evil');
    expect(values).not.toContain('url(');
  });

  it('keeps every preset unchanged', () => {
    for (const preset of STYLE_PRESETS) expect(readAppearance(preset.appearance)).toEqual(preset.appearance);
  });
});

describe('appearanceProperties', () => {
  it('lists exactly the custom properties theme.css reads', () => {
    expect(appearanceProperties({ ...DEFAULT_APPEARANCE, tintStrength: 14, textSize: 110 })).toEqual({
      '--accent-hue': '261',
      '--tint-hue': '85',
      '--tint-strength': '14%',
      '--font-body': FONT_CHOICES[0]?.stack,
      '--text-scale': '1.1',
      '--line-height': '1.5',
      '--radius': '6px',
    });
  });
});

describe('presets', () => {
  it('finds the preset a style equals', () => {
    for (const preset of STYLE_PRESETS) expect(matchingPresetId(preset.appearance)).toBe(preset.id);
    expect(matchingPresetId({ ...DEFAULT_APPEARANCE, radius: 7 })).toBeUndefined();
  });

  it('round-trips through a style file', () => {
    for (const preset of STYLE_PRESETS) {
      expect(parseStylePreset(stylePresetJson(preset.appearance))).toEqual(preset.appearance);
    }
  });

  it('ignores unknown keys and defaults bad values in a file', () => {
    const text = JSON.stringify({
      format: 'ac-notes-style',
      version: 1,
      style: { radius: 2, extra: '<script>', font: 'nope' },
    });
    expect(parseStylePreset(text)).toEqual({ ...DEFAULT_APPEARANCE, radius: 2 });
  });

  it('explains files it cannot use', () => {
    const notStyle = 'This isn’t an AC Notes style file.';
    expect(() => parseStylePreset('{nope')).toThrow(notStyle);
    expect(() => parseStylePreset('[]')).toThrow(notStyle);
    expect(() => parseStylePreset('{"format":"other","version":1,"style":{}}')).toThrow(notStyle);
    expect(() => parseStylePreset('{"format":"ac-notes-style","version":1}')).toThrow(notStyle);
    expect(() => parseStylePreset('{"format":"ac-notes-style","version":2,"style":{}}')).toThrow(
      'This style file is from a newer version of AC Notes.',
    );
  });
});

describe('hueName', () => {
  it('names every hue on the slider', () => {
    expect(hueName(0)).toBe('Rose');
    expect(hueName(50)).toBe('Orange');
    expect(hueName(DEFAULT_APPEARANCE.accentHue)).toBe('Blue');
    expect(hueName(300)).toBe('Purple');
    expect(hueName(360)).toBe('Rose');
  });
});
