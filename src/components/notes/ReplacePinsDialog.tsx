import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { PinsOnMap } from '../../db/pins';
import { recordError } from '../../lib/errorLog';

/** A location that just got a Region map, and the maps where it is pinned as a note. */
export interface ReplacePinsRequest {
  locationTitle: string;
  mapTitle: string;
  /** At least one. */
  groups: PinsOnMap[];
}

interface ReplacePinsDialogProps {
  /** Opens the dialog when set; null keeps it closed. */
  request: ReplacePinsRequest | null;
  /** Called with the pins to point at the new map. */
  onReplace: (pinIds: string[]) => Promise<void>;
  onClose: () => void;
}

function pinCount(count: number): string {
  return count === 1 ? 'a pin' : `${count} pins`;
}

/**
 * Offers to point a location's pins at its new Region map instead of at the
 * note. Pinned on one map: a yes/no question. On several: a checklist of the
 * maps, all ticked to start with.
 */
export function ReplacePinsDialog({ request, onReplace, onClose }: ReplacePinsDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (request && !dialog.open) {
      setChecked(new Set(request.groups.map((group) => group.map.id)));
      setBusy(false);
      setError(undefined);
      dialog.showModal();
      dialog.querySelector<HTMLButtonElement>('button[type="submit"]')?.focus();
    } else if (!request && dialog.open) {
      dialog.close();
    }
  }, [request]);

  function toggle(mapId: string) {
    const next = new Set(checked);
    if (next.has(mapId)) next.delete(mapId);
    else next.add(mapId);
    setChecked(next);
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!request || busy) return;
    setBusy(true);
    const pinIds = request.groups.filter((group) => checked.has(group.map.id)).flatMap((group) => group.pins);
    try {
      await onReplace(pinIds.map((pin) => pin.id));
    } catch (caught) {
      console.error('Changing the pins failed', caught);
      recordError(caught, 'changing pins');
      setError('Couldn’t change the pins. Try again?');
      setBusy(false);
    }
  }

  const groups = request?.groups ?? [];
  const single = groups.length === 1 ? groups[0] : undefined;
  const location = `“${request?.locationTitle || 'Untitled'}”`;
  const mapTitle = `“${request?.mapTitle || 'Untitled'}”`;

  return (
    // Escape is handled by the browser's <dialog>, which then fires `onClose`.
    <dialog
      ref={dialogRef}
      className="modal replace-pins-dialog"
      aria-labelledby="replace-pins-title"
      onClose={onClose}
      onClick={(event) => event.target === event.currentTarget && onClose()}
    >
      <form className="dialog-content" onSubmit={(event) => void handleSubmit(event)}>
        <h2 id="replace-pins-title">Pin the map instead?</h2>
        {single ? (
          <p>
            {location} has {pinCount(single.pins.length)} on the map “{single.map.title || 'Untitled'}”. Point{' '}
            {single.pins.length === 1 ? 'it' : 'them'} at the map {mapTitle} instead?
          </p>
        ) : (
          <>
            <p>
              {location} is pinned on these maps. Point the pins on the checked ones at the map {mapTitle} instead?
            </p>
            <ul className="replace-pins-list">
              {groups.map((group) => (
                <li key={group.map.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={checked.has(group.map.id)}
                      onChange={() => toggle(group.map.id)}
                    />
                    {group.map.title || 'Untitled'}
                    {group.pins.length > 1 && <span className="muted"> ({group.pins.length} pins)</span>}
                  </label>
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="dialog-hint">
          A pin to the map opens it, with this note beside it. Pins keep their place and label.
        </p>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-buttons">
          <button type="button" className="small-button" onClick={onClose}>
            {single ? 'No' : 'Cancel'}
          </button>
          <button type="submit" className="primary-button" disabled={busy || (!single && checked.size === 0)}>
            {single ? 'Yes, pin the map' : 'Pin the map'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
