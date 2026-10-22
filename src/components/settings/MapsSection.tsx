import type { MapSettings } from '../../lib/settings';

interface MapsSectionProps {
  maps: MapSettings;
  onChange: (maps: MapSettings) => void;
}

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
        Scroll past the zoom limits to open maps and notes
      </label>
      <p className="muted">
        Scrolling out past the farthest zoom goes to the map above. Scrolling in past the closest zoom opens the
        pin nearest the mouse, and scrolling in on a pin showing its preview opens it at once. Scrolling down past
        the end of a note opened from a pin goes back to its map. When this is off, scrolling only zooms; the zoom-out shortcut and clicking still work.
      </p>
    </section>
  );
}
