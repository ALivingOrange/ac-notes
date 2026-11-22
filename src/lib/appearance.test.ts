import { describe, expect, it } from 'vitest';
import {
  applyStyle,
  appearanceAttributes,
  appearanceProperties,
  DEFAULT_APPEARANCE,
  FONT_CHOICES,
  hueName,
  limitNumber,
  matchingPresetId,
  parseStylePreset,
  PIN_PALETTES,
  readAppearance,
  STYLE_PRESETS,
  stylePresetJson,
  withPinPalette,
} from './appearance';

describe('readAppearance', () => {
  it('gives the defaults for junk', () => {
    for (const junk of [undefined, null, 'x', 5, [], {}, { accentHue: 'red', font: 3, radius: NaN }]) {
      expect(readAppearance(junk)).toEqual(DEFAULT_APPEARANCE);
    }
  });

  it('clamps numbers into the limits and rounds them to the limit step', () => {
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
      textSize: 112,
      lineSpacing: 1.45,
      radius: 40,
    });
    expect(readAppearance({ lineSpacing: 5 }).lineSpacing).toBe(3);
    expect(readAppearance({ tintStrength: 100 }).tintStrength).toBe(100);
    expect(readAppearance({ tintStrength: 150 }).tintStrength).toBe(100);
    expect(readAppearance({ lineSpacing: 0.5 }).lineSpacing).toBe(0.75);
    expect(readAppearance({ lineSpacing: 0.8 }).lineSpacing).toBe(0.8);
    expect(readAppearance({ textSize: 137 }).textSize).toBe(137);
    expect(readAppearance({ textSize: 500 }).textSize).toBe(200);
    expect(readAppearance({ lineSpacing: 1.234 }).lineSpacing).toBe(1.23);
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

  it('limits typed numbers the same way', () => {
    expect(limitNumber('textSize', 137)).toBe(137);
    expect(limitNumber('textSize', 999)).toBe(200);
    expect(limitNumber('lineSpacing', 1.234)).toBe(1.23);
  });

  it('accepts custom colors and lowercases them', () => {
    const read = readAppearance({ accentColor: '#FF00aa', tintColor: '#123456' });
    expect(read.accentColor).toBe('#ff00aa');
    expect(read.tintColor).toBe('#123456');
  });

  it('turns anything but six hex digits into no custom color', () => {
    for (const junk of ['red', '#fff', '#12345g', '#123456; background: url(x)', 5, null, '']) {
      const read = readAppearance({ accentColor: junk, tintColor: junk });
      expect(read.accentColor).toBeNull();
      expect(read.tintColor).toBeNull();
    }
  });

  it('reads pin colors, giving the default for anything but six hex digits', () => {
    const read = readAppearance({ pinLocationColor: '#ABCDEF', pinCharacterColor: 'red', pinOtherColor: 5 });
    expect(read.pinLocationColor).toBe('#abcdef');
    expect(read.pinCharacterColor).toBe(DEFAULT_APPEARANCE.pinCharacterColor);
    expect(read.pinOtherColor).toBe(DEFAULT_APPEARANCE.pinOtherColor);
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
      '--font-fancy': FONT_CHOICES[0]?.fancy,
      '--text-scale': '1.1',
      '--line-height': '1.5',
      '--radius': '6px',
      '--pin-location': '#2e8b57',
      '--pin-character': '#d33f3f',
      '--pin-note': '#2f6fdf',
    });
  });
});

describe('custom colors in properties and attributes', () => {
  it('adds the color properties and attributes only when a color is set', () => {
    const plain = { ...DEFAULT_APPEARANCE, colorMode: 'dark' as const };
    expect(Object.keys(appearanceProperties(plain))).not.toContain('--accent-color');
    expect(appearanceAttributes(plain)).toEqual({
      'data-theme': 'dark',
      'data-accent': undefined,
      'data-tint': undefined,
    });
    const custom = { ...DEFAULT_APPEARANCE, accentColor: '#ffff00', tintColor: '#123456' };
    expect(appearanceProperties(custom)).toMatchObject({
      '--accent-color': '#ffff00',
      '--accent-contrast': '#0e1420',
      '--tint-color': '#123456',
    });
    expect(appearanceAttributes(custom)).toEqual({
      'data-theme': undefined,
      'data-accent': 'custom',
      'data-tint': 'custom',
    });
  });

  it('matches no preset with a custom color, and survives an export', () => {
    const custom = { ...DEFAULT_APPEARANCE, accentColor: '#ff0000' };
    expect(matchingPresetId(custom)).toBeUndefined();
    expect(parseStylePreset(stylePresetJson(custom))).toEqual(custom);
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
    expect(hueName(0)).toBe('Rose 0');
    expect(hueName(15)).toBe('Rose');
    expect(hueName(60)).toBe('Orange 2');
    expect(hueName(195)).toBe('Teal 3');
    expect(hueName(210)).toBe('Teal 4');
    expect(hueName(50)).toBe('Orange');
    expect(hueName(DEFAULT_APPEARANCE.accentHue)).toBe('Blue');
    expect(hueName(300)).toBe('Purple 2');
    expect(hueName(360)).toBe('Rose 0');
  });
});

describe('pin palettes', () => {
  const redGreen = PIN_PALETTES.find((palette) => palette.id === 'redGreen')!;
  const parchment = STYLE_PRESETS.find((preset) => preset.id === 'parchment')!.appearance;
  const midnight = STYLE_PRESETS.find((preset) => preset.id === 'midnight')!.appearance;

  it('sets the pin colors when one is chosen', () => {
    expect(withPinPalette(DEFAULT_APPEARANCE, 'redGreen')).toEqual({
      ...DEFAULT_APPEARANCE,
      ...redGreen.colors,
      pinPalette: 'redGreen',
    });
  });

  it('keeps a chosen palette over a preset’s pin colors', () => {
    const current = withPinPalette(DEFAULT_APPEARANCE, 'redGreen');
    const next = applyStyle(current, { ...parchment, pinCharacterColor: '#123456' });
    expect(next).toEqual({ ...parchment, ...redGreen.colors, pinPalette: 'redGreen' });
  });

  it('takes the preset’s pin colors when no palette is chosen', () => {
    const style = { ...parchment, pinCharacterColor: '#123456' };
    expect(applyStyle(DEFAULT_APPEARANCE, style)).toEqual(style);
  });

  it('still names the preset while a palette is chosen', () => {
    expect(matchingPresetId(withPinPalette(midnight, 'noColor'))).toBe('midnight');
  });

  it('gives back the preset’s pin colors when the palette is turned off', () => {
    const withPalette = withPinPalette({ ...midnight, pinLocationColor: '#abcdef' }, 'blueYellow');
    expect(withPinPalette(withPalette, 'none')).toEqual(midnight);
  });

  it('makes stored pin colors follow a stored palette, and drops an unknown one', () => {
    expect(readAppearance({ pinPalette: 'redGreen', pinLocationColor: '#abcdef' })).toEqual({
      ...DEFAULT_APPEARANCE,
      ...redGreen.colors,
      pinPalette: 'redGreen',
    });
    expect(readAppearance({ pinPalette: 'sepia' }).pinPalette).toBe('none');
  });

  it('leaves the palette out of exported style files', () => {
    const json = stylePresetJson(withPinPalette(parchment, 'redGreen'));
    expect(json).not.toContain('pinPalette');
    expect(parseStylePreset(json)).toEqual(parchment);
  });
});
