// The look of the app, chosen on the Settings page (Appearance). A style is
// only numbers and named choices, never CSS text, so a style file from
// someone else can't put anything into the page. applyAppearance turns it
// into custom properties on the root element; theme.css uses them.

import { readableTextOn } from './color';

export type ColorMode = 'system' | 'light' | 'dark';
export type FontChoice = 'system' | 'humanist' | 'serif' | 'oldStyle' | 'mono' | 'handwritten';

export interface Appearance {
  colorMode: ColorMode;
  /** 0–360: the hue of buttons, links, and highlights. */
  accentHue: number;
  /** An exact color (#rrggbb) from the color picker; when set it is used in place of the one made from accentHue. */
  accentColor: string | null;
  /** 0–360: the hue mixed into backgrounds. */
  tintHue: number;
  /** An exact color (#rrggbb) from the color picker; when set it is used in place of the one made from tintHue. */
  tintColor: string | null;
  /** 0–100 (percent): how much of the tint is mixed in; 0 = the plain backgrounds. */
  tintStrength: number;
  font: FontChoice;
  /** Percent of the browser's text size. */
  textSize: number;
  lineSpacing: number;
  /** Corner roundness in px. */
  radius: number;
  /** Map pin colors (#rrggbb): location notes and maps, character notes, and every other note. */
  pinLocationColor: string;
  pinCharacterColor: string;
  pinOtherColor: string;
  /**
   * A color-vision palette for the pins ('none' = the style's own colors).
   * While one is chosen, the three pin colors are its colors, and choosing a
   * preset or importing a style keeps them. It belongs to the viewer, so it
   * is left out of exported style files.
   */
  pinPalette: PinPaletteId;
}

export type PinPaletteId = 'none' | 'redGreen' | 'blueYellow' | 'noColor';

type PinColorKey = 'pinLocationColor' | 'pinCharacterColor' | 'pinOtherColor';
type PinColors = Pick<Appearance, PinColorKey>;

const PIN_COLOR_KEYS: PinColorKey[] = ['pinLocationColor', 'pinCharacterColor', 'pinOtherColor'];

/**
 * Pin colors that stay apart for common kinds of color blindness. The first
 * two use the Okabe–Ito colors; the last tells pins apart by lightness alone.
 */
export const PIN_PALETTES: { id: Exclude<PinPaletteId, 'none'>; label: string; colors: PinColors }[] = [
  {
    id: 'redGreen',
    label: 'Red–green safe (protanopia, deuteranopia)',
    colors: { pinLocationColor: '#0072b2', pinCharacterColor: '#e69f00', pinOtherColor: '#cc79a7' },
  },
  {
    id: 'blueYellow',
    label: 'Blue–yellow safe (tritanopia)',
    colors: { pinLocationColor: '#009e9e', pinCharacterColor: '#d62728', pinOtherColor: '#2b2b2b' },
  },
  {
    id: 'noColor',
    label: 'Light and dark (no color vision)',
    colors: { pinLocationColor: '#111111', pinCharacterColor: '#7a7a7a', pinOtherColor: '#f2f2f2' },
  },
];

type NumberKey = 'accentHue' | 'tintHue' | 'tintStrength' | 'textSize' | 'lineSpacing' | 'radius';

type NumberRange = { min: number; max: number; step: number };

/** What each slider offers: its notches. */
export const APPEARANCE_RANGES: Record<NumberKey, NumberRange> = {
  accentHue: { min: 0, max: 360, step: 15 },
  tintHue: { min: 0, max: 360, step: 15 },
  tintStrength: { min: 0, max: 30, step: 2 },
  textSize: { min: 85, max: 130, step: 5 },
  lineSpacing: { min: 1.3, max: 1.9, step: 0.1 },
  radius: { min: 0, max: 14, step: 1 },
};

/**
 * What a typed or stored value may be, wider than the sliders. Limits exist so
 * that a typed or imported value can't make the page unusable (tiny text,
 * huge corners).
 */
export const APPEARANCE_LIMITS: Record<NumberKey, NumberRange> = {
  accentHue: { min: 0, max: 360, step: 1 },
  tintHue: { min: 0, max: 360, step: 1 },
  tintStrength: { min: 0, max: 100, step: 1 },
  textSize: { min: 50, max: 200, step: 1 },
  lineSpacing: { min: 0.75, max: 3, step: 0.01 },
  radius: { min: 0, max: 40, step: 1 },
};

/** Lightness and chroma of the hue colors in light mode. Must match theme.css; used to give the color picker a starting color. */
export const ACCENT_SHADE = { l: 0.564, c: 0.183 };
export const TINT_SHADE = { l: 0.62, c: 0.13 };

const DEFAULT_STACK = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

/** A formal script, the "fancy" counterpart of the sans and handwritten fonts. */
const SCRIPT_STACK = "'Segoe Script', 'Snell Roundhand', 'URW Chancery L', Z003, cursive";
const CHANCERY_STACK = "'Apple Chancery', 'Monotype Corsiva', 'URW Chancery L', Z003, cursive";

/** `fancy` is the decorative counterpart of each font, for the odd flourish (`--font-fancy`); shown in italic where the font has one. */
export const FONT_CHOICES: { id: FontChoice; label: string; stack: string; fancy: string }[] = [
  { id: 'system', label: 'System', stack: DEFAULT_STACK, fancy: SCRIPT_STACK },

  {
    id: 'humanist',
    label: 'Humanist',
    stack: "Seravek, 'Gill Sans Nova', Ubuntu, Calibri, 'DejaVu Sans', source-sans-pro, sans-serif",
    fancy: SCRIPT_STACK,
  },
  {
    id: 'serif',
    label: 'Serif',
    stack: "Charter, 'Bitstream Charter', 'Sitka Text', Cambria, serif",
    fancy: CHANCERY_STACK,
  },
  {
    id: 'oldStyle',
    label: 'Old style',
    stack: "'Iowan Old Style', 'Palatino Linotype', 'URW Palladio L', P052, serif",
    fancy: "'Old English Text MT', 'Goudy Text', UnifrakturMaguntia, " + CHANCERY_STACK,
  },
  {
    id: 'mono',
    label: 'Monospace',
    stack: "ui-monospace, 'Cascadia Code', 'Source Code Pro', Menlo, Consolas, 'DejaVu Sans Mono', monospace",
    fancy: "'Victor Mono', 'Operator Mono', 'Cascadia Code', ui-monospace, monospace",
  },
  {
    id: 'handwritten',
    label: 'Handwritten',
    stack: "'Segoe Print', 'Bradley Hand', Chilanka, TSCu_Comic, casual, cursive",
    fancy: "'Brush Script MT', " + SCRIPT_STACK,
  },
];

const COLOR_MODES: ColorMode[] = ['system', 'light', 'dark'];

export const DEFAULT_APPEARANCE: Appearance = {
  colorMode: 'system',
  // The hue of the original light accent (#2f6fdf), so the default look is unchanged.
  accentHue: 261,
  accentColor: null,
  tintHue: 85,
  tintColor: null,
  tintStrength: 0,
  font: 'system',
  textSize: 100,
  lineSpacing: 1.5,
  radius: 6,
  pinLocationColor: '#2e8b57',
  pinCharacterColor: '#d33f3f',
  pinOtherColor: '#2f6fdf',
  pinPalette: 'none',
};

/** A number held to the limits: clamped, then rounded to the limit's step. */
export function limitNumber(key: NumberKey, value: number): number {
  const { min, max, step } = APPEARANCE_LIMITS[key];
  const clamped = Math.min(max, Math.max(min, value));
  // Round to the step from the minimum, then to 2 decimals to drop float noise.
  const stepped = min + Math.round((clamped - min) / step) * step;
  return Math.round(Math.min(max, stepped) * 100) / 100;
}

function readNumber(value: unknown, key: NumberKey): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_APPEARANCE[key];
  return limitNumber(key, value);
}

/** A color is six hex digits or nothing, never CSS text. */
function readColor(value: unknown): string | null {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : null;
}

/** A stored or imported style; anything missing, of the wrong type, or not a known choice gets its default. */
export function readAppearance(value: unknown): Appearance {
  const stored = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const colorMode = COLOR_MODES.find((mode) => mode === stored.colorMode) ?? DEFAULT_APPEARANCE.colorMode;
  const font = FONT_CHOICES.find((choice) => choice.id === stored.font)?.id ?? DEFAULT_APPEARANCE.font;
  const palette = PIN_PALETTES.find((item) => item.id === stored.pinPalette);
  return {
    colorMode,
    accentHue: readNumber(stored.accentHue, 'accentHue'),
    accentColor: readColor(stored.accentColor),
    tintHue: readNumber(stored.tintHue, 'tintHue'),
    tintColor: readColor(stored.tintColor),
    tintStrength: readNumber(stored.tintStrength, 'tintStrength'),
    font,
    textSize: readNumber(stored.textSize, 'textSize'),
    lineSpacing: readNumber(stored.lineSpacing, 'lineSpacing'),
    radius: readNumber(stored.radius, 'radius'),
    pinLocationColor: readColor(stored.pinLocationColor) ?? DEFAULT_APPEARANCE.pinLocationColor,
    pinCharacterColor: readColor(stored.pinCharacterColor) ?? DEFAULT_APPEARANCE.pinCharacterColor,
    pinOtherColor: readColor(stored.pinOtherColor) ?? DEFAULT_APPEARANCE.pinOtherColor,
    // A chosen palette always wins, so the stored colors can't drift from it.
    ...palette?.colors,
    pinPalette: palette?.id ?? 'none',
  };
}

/** Properties that are only set while a custom color is chosen. */
const CUSTOM_COLOR_PROPERTIES = ['--accent-color', '--accent-contrast', '--tint-color'];

/** The custom properties theme.css reads. Every value is built from numbers, hex colors, and the fixed font stacks. */
export function appearanceProperties(appearance: Appearance): Record<string, string> {
  const font = FONT_CHOICES.find((choice) => choice.id === appearance.font);
  const properties: Record<string, string> = {
    '--accent-hue': String(appearance.accentHue),
    '--tint-hue': String(appearance.tintHue),
    '--tint-strength': `${appearance.tintStrength}%`,
    '--font-body': font?.stack ?? DEFAULT_STACK,
    '--font-fancy': font?.fancy ?? SCRIPT_STACK,
    '--text-scale': String(appearance.textSize / 100),
    '--line-height': String(appearance.lineSpacing),
    '--radius': `${appearance.radius}px`,
    '--pin-location': appearance.pinLocationColor,
    '--pin-character': appearance.pinCharacterColor,
    '--pin-note': appearance.pinOtherColor,
  };
  if (appearance.accentColor) {
    properties['--accent-color'] = appearance.accentColor;
    properties['--accent-contrast'] = readableTextOn(appearance.accentColor);
  }
  if (appearance.tintColor) properties['--tint-color'] = appearance.tintColor;
  return properties;
}

/** The attributes on the root element: data-theme when light or dark is forced, and which colors are custom. */
export function appearanceAttributes(
  appearance: Appearance,
): Record<'data-theme' | 'data-accent' | 'data-tint', string | undefined> {
  return {
    'data-theme': appearance.colorMode === 'system' ? undefined : appearance.colorMode,
    'data-accent': appearance.accentColor ? 'custom' : undefined,
    'data-tint': appearance.tintColor ? 'custom' : undefined,
  };
}

/** Sets the style on the page: the custom properties and attributes. */
export function applyAppearance(root: HTMLElement, appearance: Appearance): void {
  const properties = appearanceProperties(appearance);
  for (const name of CUSTOM_COLOR_PROPERTIES) {
    if (!(name in properties)) root.style.removeProperty(name);
  }
  for (const [name, value] of Object.entries(properties)) root.style.setProperty(name, value);
  for (const [name, value] of Object.entries(appearanceAttributes(appearance))) {
    if (value === undefined) root.removeAttribute(name);
    else root.setAttribute(name, value);
  }
}

export const STYLE_PRESETS: { id: string; label: string; appearance: Appearance }[] = [
  { id: 'default', label: 'Default', appearance: DEFAULT_APPEARANCE },
  {
    id: 'parchment',
    label: 'Parchment',
    appearance: {
      ...DEFAULT_APPEARANCE,
      colorMode: 'light',
      accentHue: 50,
      tintHue: 85,
      tintStrength: 14,
      font: 'oldStyle',
      lineSpacing: 1.6,
      radius: 3,
      pinLocationColor: '#5b7f2b',
      pinCharacterColor: '#a3341f',
      pinOtherColor: '#3b5a8c',
    },
  },
  {
    id: 'midnight',
    label: 'Midnight',
    appearance: {
      ...DEFAULT_APPEARANCE,
      colorMode: 'dark',
      accentHue: 300,
      tintHue: 285,
      tintColor: '#07050f',
      tintStrength: 30,
      pinLocationColor: '#2fbf8f',
      pinCharacterColor: '#e0467a',
      pinOtherColor: '#7b7dff',
    },
  },
  {
    id: 'typewriter',
    label: 'Typewriter',
    appearance: {
      ...DEFAULT_APPEARANCE,
      font: 'mono',
      radius: 0,
      tintStrength: 0,
      pinLocationColor: '#2f5d3a',
      pinCharacterColor: '#b22222',
      pinOtherColor: '#3a4250',
    },
  },
  {
    id: 'darknessDementia',
    label: "(Ill Advised) Dark'ness Dement...",
    appearance: {
      colorMode: 'dark',
      accentHue: 290,
      accentColor: '#7300ff',
      tintHue: 0,
      tintColor: '#000000',
      tintStrength: 100,
      font: 'humanist',
      textSize: 110,
      lineSpacing: 0.75,
      radius: 0,
      pinLocationColor: '#ff00ff',
      pinCharacterColor: '#8a0303',
      pinOtherColor: '#2a1a8f',
      pinPalette: 'none',
    },
  },
];

/**
 * The preset the style equals exactly, if any. The pin palette is the
 * viewer's, not the style's, and while one is chosen the pin colors are its,
 * so neither counts then.
 */
export function matchingPresetId(appearance: Appearance): string | undefined {
  const keys = (Object.keys(DEFAULT_APPEARANCE) as (keyof Appearance)[]).filter(
    (key) => key !== 'pinPalette' && (appearance.pinPalette === 'none' || !PIN_COLOR_KEYS.includes(key as PinColorKey)),
  );
  return STYLE_PRESETS.find((preset) => keys.every((key) => preset.appearance[key] === appearance[key]))?.id;
}

/** A new style (a preset or an imported file) put in place of the current one, keeping the current pin palette. */
export function applyStyle(current: Appearance, style: Appearance): Appearance {
  return withPinPalette({ ...style, pinPalette: current.pinPalette }, current.pinPalette);
}

/**
 * The style with a pin palette chosen. 'none' gives the pins back the colors
 * of the preset the style matches, or the default colors if it matches none.
 */
export function withPinPalette(appearance: Appearance, id: PinPaletteId): Appearance {
  const palette = PIN_PALETTES.find((item) => item.id === id);
  if (palette) return { ...appearance, ...palette.colors, pinPalette: palette.id };
  // Without a palette the pin colors are already the style's own.
  if (appearance.pinPalette === 'none') return appearance;
  const presetId = matchingPresetId(appearance);
  const preset = STYLE_PRESETS.find((item) => item.id === presetId)?.appearance ?? DEFAULT_APPEARANCE;
  return {
    ...appearance,
    pinLocationColor: preset.pinLocationColor,
    pinCharacterColor: preset.pinCharacterColor,
    pinOtherColor: preset.pinOtherColor,
    pinPalette: 'none',
  };
}

/** Where each color name starts on the hue slider, in order. Past the last one it is the first again. */
const HUE_NAMES: { from: number; name: string }[] = [
  { from: 0, name: 'Rose' },
  { from: 20, name: 'Red' },
  { from: 45, name: 'Orange' },
  { from: 75, name: 'Yellow' },
  { from: 105, name: 'Lime' },
  { from: 135, name: 'Green' },
  { from: 165, name: 'Teal' },
  { from: 215, name: 'Sky' },
  { from: 245, name: 'Blue' },
  { from: 280, name: 'Purple' },
  { from: 320, name: 'Magenta' },
  { from: 345, name: 'Rose' },
];

/** For the bit: a color's later slider notches are named "<color> 2", "<color> 3"… Rose's sits where the slider wraps. */
const SECOND_NOTCH_NAMES: Record<number, string> = {
  0: 'Rose 0',
  360: 'Rose 0',
  60: 'Orange 2',
  90: 'Yellow 2',
  120: 'Lime 2',
  150: 'Green 2',
  180: 'Teal 2',
  195: 'Teal 3',
  210: 'Teal 4',
  240: 'Sky 2',
  270: 'Blue 2',
  300: 'Purple 2',
  315: 'Purple 3',
  345: 'Rose 2',
};

/** A plain name for a hue (0–360), shown beside the color sliders in place of the number. */
export function hueName(hue: number): string {
  const second = SECOND_NOTCH_NAMES[hue];
  if (second) return second;
  let name = 'Rose';
  for (const entry of HUE_NAMES) if (hue >= entry.from) name = entry.name;
  return name;
}

const STYLE_FILE_FORMAT = 'ac-notes-style';
const STYLE_FILE_VERSION = 1;

/** A style as the text of a small JSON file, for Export. */
export function stylePresetJson(appearance: Appearance): string {
  // The pin palette is the viewer's own choice, not part of the style: the file gets the style's own pin colors.
  const { pinPalette: _pinPalette, ...style } = withPinPalette(appearance, 'none');
  return JSON.stringify({ format: STYLE_FILE_FORMAT, version: STYLE_FILE_VERSION, style }, null, 2);
}

/** Reads a style file. Throws an Error a user can read; unknown keys are ignored and bad values get defaults. */
export function parseStylePreset(text: string): Appearance {
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error('This isn’t an AC Notes style file.');
  }
  const stored = typeof file === 'object' && file !== null ? (file as Record<string, unknown>) : {};
  if (stored.format !== STYLE_FILE_FORMAT || typeof stored.style !== 'object' || stored.style === null) {
    throw new Error('This isn’t an AC Notes style file.');
  }
  if (typeof stored.version === 'number' && stored.version > STYLE_FILE_VERSION) {
    throw new Error('This style file is from a newer version of AC Notes.');
  }
  return readAppearance(stored.style);
}
