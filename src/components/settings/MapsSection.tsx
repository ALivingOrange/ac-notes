import type { MapSettings } from '../../lib/settings';

interface MapsSectionProps {
  maps: MapSettings;
  onChange: (maps: MapSettings) => void;
}

const ZOOM_SCROLLING_HINT =
  'Scroll past the zoom limits to move between maps: out to the map above, in to the pin under the mouse. ' +
  'Scrolling past the end of a note opened from a pin returns to its map. Off: scrolling only zooms.';

/** How the map viewer behaves. */
export function MapsSection({ maps, onChange }: MapsSectionProps) {
  return (
    <section className="settings-section" aria-labelledby="maps-heading">
      <h2 id="maps-heading">Maps</h2>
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
