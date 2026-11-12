// The look of the app, chosen on the Settings page (Appearance). A style is
// only numbers and named choices, never CSS text, so a style file from
// someone else can't put anything into the page. applyAppearance turns it
// into custom properties on the root element; theme.css uses them.

export type ColorMode = 'system' | 'light' | 'dark';
export type FontChoice = 'system' | 'humanist' | 'serif' | 'oldStyle' | 'mono' | 'handwritten';

export interface Appearance {
  colorMode: ColorMode;
  /** 0–360: the hue of buttons, links, and highlights. */
  accentHue: number;
  /** 0–360: the hue mixed into backgrounds. */
  tintHue: number;
  /** 0–30 (percent): how much of the tint is mixed in; 0 = the plain backgrounds. */
  tintStrength: number;
  font: FontChoice;
  /** Percent of the browser's text size. */
  textSize: number;
  lineSpacing: number;
  /** Corner roundness in px. */
  radius: number;
}

type NumberKey = 'accentHue' | 'tintHue' | 'tintStrength' | 'textSize' | 'lineSpacing' | 'radius';

export const APPEARANCE_RANGES: Record<NumberKey, { min: number; max: number; step: number }> = {
  accentHue: { min: 0, max: 360, step: 1 },
  tintHue: { min: 0, max: 360, step: 1 },
  tintStrength: { min: 0, max: 30, step: 1 },
  textSize: { min: 85, max: 130, step: 5 },
  lineSpacing: { min: 1.3, max: 1.9, step: 0.05 },
  radius: { min: 0, max: 14, step: 1 },
};

const DEFAULT_STACK = "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif";

export const FONT_CHOICES: { id: FontChoice; label: string; stack: string }[] = [
  { id: 'system', label: 'System', stack: DEFAULT_STACK },

  {
    id: 'humanist',
    label: 'Humanist',
    stack: "Seravek, 'Gill Sans Nova', Ubuntu, Calibri, 'DejaVu Sans', source-sans-pro, sans-serif",
  },
  { id: 'serif', label: 'Serif', stack: "Charter, 'Bitstream Charter', 'Sitka Text', Cambria, serif" },
  {
    id: 'oldStyle',
    label: 'Old style',
    stack: "'Iowan Old Style', 'Palatino Linotype', 'URW Palladio L', P052, serif",
  },
  {
    id: 'mono',
    label: 'Monospace',
    stack: "ui-monospace, 'Cascadia Code', 'Source Code Pro', Menlo, Consolas, 'DejaVu Sans Mono', monospace",
  },
  {
    id: 'handwritten',
    label: 'Handwritten',
    stack: "'Segoe Print', 'Bradley Hand', Chilanka, TSCu_Comic, casual, cursive",
  },
];

const COLOR_MODES: ColorMode[] = ['system', 'light', 'dark'];

export const DEFAULT_APPEARANCE: Appearance = {
  colorMode: 'system',
  // The hue of the original light accent (#2f6fdf), so the default look is unchanged.
  accentHue: 261,
  tintHue: 85,
  tintStrength: 0,
  font: 'system',
  textSize: 100,
  lineSpacing: 1.5,
  radius: 6,
};

function readNumber(value: unknown, key: NumberKey): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_APPEARANCE[key];
  const { min, max, step } = APPEARANCE_RANGES[key];
  const clamped = Math.min(max, Math.max(min, value));
  // Round to the step from the minimum, then to 2 decimals to drop float noise.
  const stepped = min + Math.round((clamped - min) / step) * step;
  return Math.round(Math.min(max, stepped) * 100) / 100;
}

/** A stored or imported style; anything missing, of the wrong type, or not a known choice gets its default. */
export function readAppearance(value: unknown): Appearance {
  const stored = typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const colorMode = COLOR_MODES.find((mode) => mode === stored.colorMode) ?? DEFAULT_APPEARANCE.colorMode;
  const font = FONT_CHOICES.find((choice) => choice.id === stored.font)?.id ?? DEFAULT_APPEARANCE.font;
  return {
    colorMode,
    accentHue: readNumber(stored.accentHue, 'accentHue'),
    tintHue: readNumber(stored.tintHue, 'tintHue'),
    tintStrength: readNumber(stored.tintStrength, 'tintStrength'),
    font,
    textSize: readNumber(stored.textSize, 'textSize'),
    lineSpacing: readNumber(stored.lineSpacing, 'lineSpacing'),
    radius: readNumber(stored.radius, 'radius'),
  };
}

/** The custom properties theme.css reads. Every value is built from numbers and the fixed font stacks. */
export function appearanceProperties(appearance: Appearance): Record<string, string> {
  const stack = FONT_CHOICES.find((choice) => choice.id === appearance.font)?.stack ?? DEFAULT_STACK;
  return {
    '--accent-hue': String(appearance.accentHue),
    '--tint-hue': String(appearance.tintHue),
    '--tint-strength': `${appearance.tintStrength}%`,
    '--font-body': stack,
    '--text-scale': String(appearance.textSize / 100),
    '--line-height': String(appearance.lineSpacing),
    '--radius': `${appearance.radius}px`,
  };
}

/** Sets the style on the page: the custom properties, and data-theme when light or dark is forced. */
export function applyAppearance(root: HTMLElement, appearance: Appearance): void {
  for (const [name, value] of Object.entries(appearanceProperties(appearance))) {
    root.style.setProperty(name, value);
  }
  if (appearance.colorMode === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', appearance.colorMode);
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
    },
  },
  {
    id: 'midnight',
    label: 'Midnight',
    appearance: { ...DEFAULT_APPEARANCE, colorMode: 'dark', accentHue: 300, tintHue: 285, tintStrength: 10 },
  },
  {
    id: 'typewriter',
    label: 'Typewriter',
    appearance: { ...DEFAULT_APPEARANCE, font: 'mono', radius: 0, tintStrength: 0 },
  },
];

/** The preset the style equals exactly, if any. */
export function matchingPresetId(appearance: Appearance): string | undefined {
  const keys = Object.keys(DEFAULT_APPEARANCE) as (keyof Appearance)[];
  return STYLE_PRESETS.find((preset) => keys.every((key) => preset.appearance[key] === appearance[key]))?.id;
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

/** A plain name for a hue (0–360), shown beside the color sliders in place of the number. */
export function hueName(hue: number): string {
  let name = 'Rose';
  for (const entry of HUE_NAMES) if (hue >= entry.from) name = entry.name;
  return name;
}

const STYLE_FILE_FORMAT = 'ac-notes-style';
const STYLE_FILE_VERSION = 1;

/** A style as the text of a small JSON file, for Export. */
export function stylePresetJson(appearance: Appearance): string {
  return JSON.stringify({ format: STYLE_FILE_FORMAT, version: STYLE_FILE_VERSION, style: appearance }, null, 2);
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
