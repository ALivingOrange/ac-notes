// Buttons for hiding and showing the side panels: the sidebar on the left,
// and the location panel on the right of maps and notes.

type Side = 'left' | 'right';

/** Points toward the edge the panel hides into. */
const HIDE_ARROWS: Record<Side, string> = { left: '«', right: '»' };
const SHOW_ARROWS: Record<Side, string> = { left: '»', right: '«' };

interface PanelHideButtonProps {
  side: Side;
  /** What the panel holds, e.g. "sidebar". */
  label: string;
  onHide: () => void;
}

/** The button in a side panel that hides it. */
export function PanelHideButton({ side, label, onHide }: PanelHideButtonProps) {
  return (
    <button
      type="button"
      className="panel-hide-button"
      title={`Hide ${label}`}
      aria-label={`Hide ${label}`}
      onClick={onHide}
    >
      {HIDE_ARROWS[side]}
    </button>
  );
}

interface PanelRailProps {
  side: Side;
  /** What the panel holds, shown sideways on the strip, e.g. "Sidebar" or a location's name. */
  label: string;
  onShow: () => void;
}

/** A thin strip that stands in for a hidden side panel. Clicking it shows the panel again. */
export function PanelRail({ side, label, onShow }: PanelRailProps) {
  return (
    <button type="button" className={`panel-rail panel-rail-${side}`} title={`Show ${label}`} onClick={onShow}>
      <span className="panel-rail-arrow" aria-hidden="true">
        {SHOW_ARROWS[side]}
      </span>
      <span className="panel-rail-label">{label}</span>
    </button>
  );
}
