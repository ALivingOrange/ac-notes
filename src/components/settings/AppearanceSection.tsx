import { Fragment, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ACCENT_SHADE,
  APPEARANCE_LIMITS,
  applyStyle,
  APPEARANCE_RANGES,
  FONT_CHOICES,
  hueName,
  limitNumber,
  matchingPresetId,
  parseStylePreset,
  PIN_PALETTES,
  STYLE_PRESETS,
  stylePresetJson,
  TINT_SHADE,
  type Appearance,
  type ColorMode,
  type FontChoice,
  type PinPaletteId,
  withPinPalette,
} from '../../lib/appearance';
import { hexToOklch, oklchToHex } from '../../lib/color';
import { downloadFile } from '../../lib/download';

interface AppearanceSectionProps {
  appearance: Appearance;
  onChange: (appearance: Appearance) => void;
}

/** The three pin colors that can be chosen; map pins share the location color, web-link pins keep theirs. */
const PIN_COLORS: { key: 'pinLocationColor' | 'pinCharacterColor' | 'pinOtherColor'; label: string }[] = [
  { key: 'pinLocationColor', label: 'Location and map pins' },
  { key: 'pinCharacterColor', label: 'Character pins' },
  { key: 'pinOtherColor', label: 'Other note pins' },
];

const COLOR_MODES: { mode: ColorMode; label: string }[] = [
  { mode: 'system', label: 'Match my device' },
  { mode: 'light', label: 'Light' },
  { mode: 'dark', label: 'Dark' },
];

// A style file is a few hundred bytes; anything much bigger isn't one.
const MAX_STYLE_FILE_BYTES = 100 * 1024;

interface SliderRowProps {
  label: string;
  id: string;
  value: number;
  /** The slider's notches. */
  range: { min: number; max: number; step: number };
  /** The value as read out by screen readers, e.g. "110%". */
  shown: string;
  /** What goes after the slider: the value, and for colors the swatch. */
  after: ReactNode;
  onChange: (value: number) => void;
}

/** One notch per slider step, from min to max. */
function notchValues({ min, max, step }: { min: number; max: number; step: number }): number[] {
  const count = Math.round((max - min) / step);
  return Array.from({ length: count + 1 }, (_, index) => Math.round((min + index * step) * 100) / 100);
}

function SliderRow({ label, id, value, range, shown, after, onChange }: SliderRowProps) {
  const notchesId = `${id}-notches`;
  return (
    <>
      <label htmlFor={id}>{label}</label>
      <div className="appearance-control">
        <input
          id={id}
          type="range"
          min={range.min}
          max={range.max}
          step={range.step}
          list={notchesId}
          value={value}
          aria-valuetext={shown}
          onChange={(event) => onChange(Number(event.target.value))}
        />
        <datalist id={notchesId}>
          {notchValues(range).map((notch) => (
            <option key={notch} value={notch} />
          ))}
        </datalist>
        {after}
      </div>
    </>
  );
}

interface EditableNumberProps {
  label: string;
  value: number;
  /** The value as shown, e.g. "110%". */
  shown: string;
  limits: { min: number; max: number; step: number };
  onCommit: (value: number) => void;
}

/** A value that turns into a number field when clicked, so any value within the limits can be typed. */
function EditableNumber({ label, value, shown, limits, onCommit }: EditableNumberProps) {
  const [draft, setDraft] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const editing = draft !== undefined;

  useEffect(() => {
    if (editing) {
      input.current?.focus();
      input.current?.select();
    }
  }, [editing]);

  function commit() {
    const typed = Number(draft);
    setDraft(undefined);
    if (draft === undefined || draft.trim() === '' || !Number.isFinite(typed)) return;
    onCommit(typed);
  }

  if (draft === undefined) {
    return (
      <button
        type="button"
        className="appearance-value"
        title="Click to type a value"
        aria-label={`${label}: ${shown}. Click to type a value`}
        onClick={() => setDraft(String(value))}
      >
        {shown}
      </button>
    );
  }
  return (
    <input
      ref={input}
      type="number"
      className="appearance-value-input"
      aria-label={label}
      min={limits.min}
      max={limits.max}
      step={limits.step}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          commit();
        } else if (event.key === 'Escape') {
          event.stopPropagation();
          setDraft(undefined);
        }
      }}
    />
  );
}

type NumberKey = 'tintStrength' | 'textSize' | 'lineSpacing' | 'radius';

function shownTintStrength(strength: number): string {
  return strength === 0 ? 'Off' : `${strength}%`;
}

/** The look of the app: colors, font, and sizes, with presets that can be exported and imported. */
export function AppearanceSection({ appearance, onChange }: AppearanceSectionProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [importError, setImportError] = useState<string>();
  const presetId = matchingPresetId(appearance);

  async function importFile(file: File) {
    try {
      if (file.size > MAX_STYLE_FILE_BYTES) throw new Error('This file is too big to be a style file.');
      onChange(applyStyle(appearance, parseStylePreset(await file.text())));
      setImportError(undefined);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : 'This file couldn’t be read.');
    }
  }

  function exportStyle() {
    downloadFile(new Blob([stylePresetJson(appearance)], { type: 'application/json' }), 'ac-notes-style.json');
  }

  function numberValue(key: NumberKey, label: string, shown: string) {
    return (
      <EditableNumber
        label={label}
        value={appearance[key]}
        shown={shown}
        limits={APPEARANCE_LIMITS[key]}
        onCommit={(typed) => onChange({ ...appearance, [key]: limitNumber(key, typed) })}
      />
    );
  }

  return (
    <section className="settings-section" aria-labelledby="appearance-heading">
      <h2 id="appearance-heading">Appearance</h2>
      <div className="appearance-grid">
        <label htmlFor="appearance-preset">Preset</label>
        <div className="appearance-control">
          <select
            id="appearance-preset"
            value={presetId ?? 'custom'}
            onChange={(event) => {
              const preset = STYLE_PRESETS.find((item) => item.id === event.target.value);
              if (preset) onChange(applyStyle(appearance, preset.appearance));
            }}
          >
            {presetId === undefined && (
              <option value="custom" disabled>
                Custom
              </option>
            )}
            {STYLE_PRESETS.map((preset) => (
              <option key={preset.id} value={preset.id}>
                {preset.label}
              </option>
            ))}
          </select>
          <button type="button" className="small-button" onClick={() => fileInput.current?.click()}>
            Import…
          </button>
          <button type="button" className="small-button" onClick={exportStyle}>
            Export
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            hidden
            aria-label="Style file"
            onChange={(event) => {
              const file = event.target.files?.[0];
              // Clear it so the same file can be chosen again.
              event.target.value = '';
              if (file) void importFile(file);
            }}
          />
        </div>
        {importError && (
          <p className="form-error" role="alert">
            {importError}
          </p>
        )}

        <label htmlFor="appearance-color-mode">Color mode</label>
        <select
          id="appearance-color-mode"
          value={appearance.colorMode}
          onChange={(event) => onChange({ ...appearance, colorMode: event.target.value as ColorMode })}
        >
          {COLOR_MODES.map(({ mode, label }) => (
            <option key={mode} value={mode}>
              {label}
            </option>
          ))}
        </select>

        <SliderRow
          label="Accent color"
          id="appearance-accent-hue"
          value={appearance.accentHue}
          range={APPEARANCE_RANGES.accentHue}
          shown={appearance.accentColor ? 'Custom' : hueName(appearance.accentHue)}
          after={
            <>
              <span className="appearance-value">
                {appearance.accentColor ? 'Custom' : hueName(appearance.accentHue)}
              </span>
              <input
                type="color"
                className="appearance-swatch"
                aria-label="Pick any accent color"
                title="Pick any color"
                style={{ background: 'var(--accent)' }}
                value={appearance.accentColor ?? oklchToHex({ ...ACCENT_SHADE, h: appearance.accentHue })}
                onChange={(event) =>
                  onChange({
                    ...appearance,
                    accentColor: event.target.value,
                    accentHue: Math.round(hexToOklch(event.target.value).h) % 360,
                  })
                }
              />
            </>
          }
          onChange={(accentHue) => onChange({ ...appearance, accentHue, accentColor: null })}
        />
        <SliderRow
          label="Background tint"
          id="appearance-tint-hue"
          value={appearance.tintHue}
          range={APPEARANCE_RANGES.tintHue}
          shown={appearance.tintColor ? 'Custom' : hueName(appearance.tintHue)}
          after={
            <>
              <span className="appearance-value">{appearance.tintColor ? 'Custom' : hueName(appearance.tintHue)}</span>
              <input
                type="color"
                className="appearance-swatch"
                aria-label="Pick any tint color"
                title="Pick any color"
                style={{ background: 'var(--tint)' }}
                value={appearance.tintColor ?? oklchToHex({ ...TINT_SHADE, h: appearance.tintHue })}
                onChange={(event) =>
                  onChange({
                    ...appearance,
                    tintColor: event.target.value,
                    tintHue: Math.round(hexToOklch(event.target.value).h) % 360,
                  })
                }
              />
            </>
          }
          onChange={(tintHue) => onChange({ ...appearance, tintHue, tintColor: null })}
        />
        <SliderRow
          label="Tint strength"
          id="appearance-tint-strength"
          value={appearance.tintStrength}
          range={APPEARANCE_RANGES.tintStrength}
          shown={shownTintStrength(appearance.tintStrength)}
          after={numberValue('tintStrength', 'Tint strength', shownTintStrength(appearance.tintStrength))}
          onChange={(tintStrength) => onChange({ ...appearance, tintStrength })}
        />

        <label htmlFor="appearance-font">Font style</label>
        <select
          id="appearance-font"
          value={appearance.font}
          onChange={(event) => onChange({ ...appearance, font: event.target.value as FontChoice })}
        >
          {FONT_CHOICES.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.label}
            </option>
          ))}
        </select>

        <SliderRow
          label="Text size"
          id="appearance-text-size"
          value={appearance.textSize}
          range={APPEARANCE_RANGES.textSize}
          shown={`${appearance.textSize}%`}
          after={numberValue('textSize', 'Text size', `${appearance.textSize}%`)}
          onChange={(textSize) => onChange({ ...appearance, textSize })}
        />
        <SliderRow
          label="Line spacing"
          id="appearance-line-spacing"
          value={appearance.lineSpacing}
          range={APPEARANCE_RANGES.lineSpacing}
          shown={String(appearance.lineSpacing)}
          after={numberValue('lineSpacing', 'Line spacing', String(appearance.lineSpacing))}
          onChange={(lineSpacing) => onChange({ ...appearance, lineSpacing })}
        />
        <SliderRow
          label="Corner roundness"
          id="appearance-radius"
          value={appearance.radius}
          range={APPEARANCE_RANGES.radius}
          shown={`${appearance.radius}px`}
          after={numberValue('radius', 'Corner roundness', `${appearance.radius}px`)}
          onChange={(radius) => onChange({ ...appearance, radius })}
        />

        <label htmlFor="appearance-pin-palette">Pin colors</label>
        <select
          id="appearance-pin-palette"
          value={appearance.pinPalette}
          onChange={(event) => onChange(withPinPalette(appearance, event.target.value as PinPaletteId))}
        >
          <option value="none">Style colors</option>
          {PIN_PALETTES.map((palette) => (
            <option key={palette.id} value={palette.id}>
              {palette.label}
            </option>
          ))}
        </select>
        <div className="appearance-pin-colors">
          {PIN_COLORS.map(({ key, label }) => (
            <Fragment key={key}>
              <label htmlFor={`appearance-${key}`}>{label}</label>
              <div className="appearance-control">
                <input
                  id={`appearance-${key}`}
                  type="color"
                  className="appearance-swatch"
                  title="Pick any color"
                  style={{ background: appearance[key] }}
                  value={appearance[key]}
                  // A color picked by hand is the style's own again, so the palette is let go.
                  onChange={(event) => onChange({ ...appearance, [key]: event.target.value, pinPalette: 'none' })}
                />
              </div>
            </Fragment>
          ))}
        </div>
      </div>
    </section>
  );
}
