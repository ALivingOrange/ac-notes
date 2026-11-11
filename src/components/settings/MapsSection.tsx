import type { ScrollMode } from '../../lib/mapView';
import type { MapSettings } from '../../lib/settings';

interface MapsSectionProps {
  maps: MapSettings;
  onChange: (maps: MapSettings) => void;
}

const ZOOM_SCROLLING_HINT =
  'Scroll past the zoom limits to move between maps. Out goes to the map above, in to a pin under the mouse. ' +
  'Off: scrolling only zooms.';

const SCROLL_MODES: { mode: ScrollMode; label: string; hint: string }[] = [
  { mode: 'zoom', label: 'Zoom (mouse wheel)', hint: 'Scrolling zooms the map; drag to move it.' },
  {
    mode: 'pan',
    label: 'Pan (trackpad)',
    hint: 'Two-finger scrolling moves the map; pinch to zoom.',
  },
];

/** How the map viewer behaves. */
export function MapsSection({ maps, onChange }: MapsSectionProps) {
  return (
    <section className="settings-section" aria-labelledby="maps-heading">
      <h2 id="maps-heading">Maps</h2>
      <fieldset className="settings-choice">
        <legend>Scrolling on a map</legend>
        {SCROLL_MODES.map(({ mode, label, hint }) => (
          <label key={mode} className="settings-check">
            <input
              type="radio"
              name="map-scroll-mode"
              value={mode}
              checked={maps.scrollMode === mode}
              onChange={() => onChange({ ...maps, scrollMode: mode })}
            />
            <span>
              {label}
              <span className="settings-choice-hint">{hint}</span>
            </span>
          </label>
        ))}
        <p className="settings-choice-note">Ctrl+scroll always zooms. The + and − buttons and keys work in both.</p>
      </fieldset>
      <label className="settings-check">
        <input
          type="checkbox"
          checked={maps.scrollNavigation}
          onChange={(event) => onChange({ ...maps, scrollNavigation: event.target.checked })}
        />
        <span className="has-hint" title={ZOOM_SCROLLING_HINT}>
          Zoom Scrolling
        </span>
      </label>
    </section>
  );
}
