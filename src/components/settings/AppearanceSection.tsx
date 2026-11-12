import { useRef, useState } from 'react';
import {
  APPEARANCE_RANGES,
  FONT_CHOICES,
  hueName,
  matchingPresetId,
  parseStylePreset,
  STYLE_PRESETS,
  stylePresetJson,
  type Appearance,
  type ColorMode,
  type FontChoice,
} from '../../lib/appearance';
import { downloadFile } from '../../lib/download';

interface AppearanceSectionProps {
  appearance: Appearance;
  onChange: (appearance: Appearance) => void;
}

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
  range: { min: number; max: number; step: number };
  /** The value as shown beside the slider, e.g. "110%". */
  shown: string;
  /** The name of a style property whose color is shown as a swatch after the slider. */
  swatch?: string;
  onChange: (value: number) => void;
}

function SliderRow({ label, id, value, range, shown, swatch, onChange }: SliderRowProps) {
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
          value={value}
          aria-valuetext={shown}
          onChange={(event) => onChange(Number(event.target.value))}
        />
        <span className="appearance-value">{shown}</span>
        {swatch && <span className="appearance-swatch" style={{ background: `var(${swatch})` }} aria-hidden="true" />}
      </div>
    </>
  );
}

/** The look of the app: colors, font, and sizes, with presets that can be exported and imported. */
export function AppearanceSection({ appearance, onChange }: AppearanceSectionProps) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [importError, setImportError] = useState<string>();
  const presetId = matchingPresetId(appearance);

  async function importFile(file: File) {
    try {
      if (file.size > MAX_STYLE_FILE_BYTES) throw new Error('This file is too big to be a style file.');
      onChange(parseStylePreset(await file.text()));
      setImportError(undefined);
    } catch (error) {
      setImportError(error instanceof Error ? error.message : 'This file couldn’t be read.');
    }
  }

  function exportStyle() {
    downloadFile(new Blob([stylePresetJson(appearance)], { type: 'application/json' }), 'ac-notes-style.json');
  }

  return (
    <section className="settings-section" aria-labelledby="appearance-heading">
      <h2 id="appearance-heading">Appearance</h2>
      <p className="muted">Changes apply as you make them, in this browser only.</p>
      <div className="appearance-grid">
        <label htmlFor="appearance-preset">Preset</label>
        <div className="appearance-control">
          <select
            id="appearance-preset"
            value={presetId ?? 'custom'}
            onChange={(event) => {
              const preset = STYLE_PRESETS.find((item) => item.id === event.target.value);
              if (preset) onChange(preset.appearance);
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
          shown={hueName(appearance.accentHue)}
          swatch="--accent"
          onChange={(accentHue) => onChange({ ...appearance, accentHue })}
        />
        <SliderRow
          label="Background tint"
          id="appearance-tint-hue"
          value={appearance.tintHue}
          range={APPEARANCE_RANGES.tintHue}
          shown={hueName(appearance.tintHue)}
          swatch="--tint"
          onChange={(tintHue) => onChange({ ...appearance, tintHue })}
        />
        <SliderRow
          label="Tint strength"
          id="appearance-tint-strength"
          value={appearance.tintStrength}
          range={APPEARANCE_RANGES.tintStrength}
          shown={appearance.tintStrength === 0 ? 'Off' : `${appearance.tintStrength}%`}
          onChange={(tintStrength) => onChange({ ...appearance, tintStrength })}
        />

        <label htmlFor="appearance-font">Font</label>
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
          onChange={(textSize) => onChange({ ...appearance, textSize })}
        />
        <SliderRow
          label="Line spacing"
          id="appearance-line-spacing"
          value={appearance.lineSpacing}
          range={APPEARANCE_RANGES.lineSpacing}
          shown={String(appearance.lineSpacing)}
          onChange={(lineSpacing) => onChange({ ...appearance, lineSpacing })}
        />
        <SliderRow
          label="Corner roundness"
          id="appearance-radius"
          value={appearance.radius}
          range={APPEARANCE_RANGES.radius}
          shown={`${appearance.radius}px`}
          onChange={(radius) => onChange({ ...appearance, radius })}
        />
      </div>
    </section>
  );
}
