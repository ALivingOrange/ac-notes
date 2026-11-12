import { useEffect, useMemo, useRef, useState, type FormEvent, type PointerEvent } from 'react';
import { createChildMap, type CopiedPin } from '../../db/maps';
import { isLinkRef, type CampaignMap, type Pin } from '../../db/schema';
import {
  canCrop,
  cropBox,
  cropCenter,
  cropDrawing,
  drawingToBlob,
  pointInCrop,
  rectBetween,
  type Bounds,
  type Drawing,
} from '../../lib/drawing';
import { recordError } from '../../lib/errorLog';
import type { Point } from '../../lib/mapView';
import { DrawingArt } from './DrawingEditor';

interface MapFromAreaDialogProps {
  map: CampaignMap;
  /** The map's drawing. */
  drawing: Drawing;
  /** The map's pins; those to notes and web links inside the box can be copied to the new map. */
  pins: Pin[];
  pinLabel: (pin: Pin) => string;
  onClose: () => void;
}

/** A pin that can be copied to the new map, and where it lands there (percentages). */
interface CopyablePin {
  pin: Pin;
  point: Point;
}

/**
 * Makes a new map from the part of a drawn map inside a box the user drags. The new map starts as a
 * scaled-up copy of the shapes in the box, and this map gets a pin to it at the box's center.
 */
export function MapFromAreaDialog({ map, drawing, pins, pinLabel, onClose }: MapFromAreaDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const overlayRef = useRef<SVGSVGElement>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState('');
  /** The box being dragged, as its two corners. */
  const [drag, setDrag] = useState<{ start: Point; current: Point }>();
  /** The box that was dragged out and is big enough to cut out. */
  const [box, setBox] = useState<Bounds>();
  /** Whether the last box was too small, and was dropped. */
  const [tooSmall, setTooSmall] = useState(false);
  const [copyPins, setCopyPins] = useState(true);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    dialogRef.current?.showModal();
    titleRef.current?.focus();
  }, []);

  const shown = drag ? cropBox(drawing, rectBetween(drag.start, drag.current)) : box;

  // Pins to maps are never copied: that would change where those maps zoom out to.
  const copyable = useMemo<CopyablePin[]>(() => {
    if (!box) return [];
    return pins.flatMap((pin) => {
      if (isLinkRef(pin.target) && pin.target.kind === 'map') return [];
      const point = pointInCrop(drawing, box, { x: pin.x, y: pin.y });
      return point ? [{ pin, point }] : [];
    });
  }, [pins, drawing, box]);

  /** The pointer's position in pixels of the drawing, kept inside it. */
  function drawingPoint(event: PointerEvent): Point {
    const rect = overlayRef.current!.getBoundingClientRect();
    const clamp = (value: number, max: number) => Math.min(max, Math.max(0, value));
    return {
      x: clamp(((event.clientX - rect.left) / rect.width) * drawing.width, drawing.width),
      y: clamp(((event.clientY - rect.top) / rect.height) * drawing.height, drawing.height),
    };
  }

  function handlePointerDown(event: PointerEvent) {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const point = drawingPoint(event);
    setDrag({ start: point, current: point });
  }

  function handlePointerMove(event: PointerEvent) {
    if (drag) setDrag({ start: drag.start, current: drawingPoint(event) });
  }

  function handlePointerUp(event: PointerEvent) {
    if (!drag) return;
    const dragged = cropBox(drawing, rectBetween(drag.start, drawingPoint(event)));
    setDrag(undefined);
    setBox(canCrop(dragged) ? dragged : undefined);
    setTooSmall(!canCrop(dragged));
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (!box || busy) return;
    setBusy(true);
    const copied: CopiedPin[] = copyPins
      ? copyable.map(({ pin, point }) => ({
          x: point.x,
          y: point.y,
          target: pin.target,
          ...(pin.label !== undefined && { label: pin.label }),
          ...(pin.ignoreScrollZoom && { ignoreScrollZoom: pin.ignoreScrollZoom }),
        }))
      : [];
    try {
      await createChildMap({
        parentMapId: map.id,
        title: title.trim() || 'Untitled map',
        image: drawingToBlob(cropDrawing(drawing, box)),
        pin: cropCenter(drawing, box),
        pins: copied,
      });
      onClose();
    } catch (caught) {
      console.error('Creating the map from an area failed', caught);
      recordError(caught, 'creating a map from an area');
      setError('Couldn’t save the map. The browser may be out of storage space.');
      setBusy(false);
    }
  }

  const { width, height } = drawing;
  return (
    <dialog
      ref={dialogRef}
      className="modal new-map-dialog-drawing"
      aria-labelledby="map-from-area-title"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <form className="dialog-content" onSubmit={(event) => void handleSubmit(event)}>
        <h2 id="map-from-area-title">New map from part of {map.title || 'Untitled'}</h2>
        <div className="field">
          <label htmlFor="map-from-area-name">Title</label>
          <input
            ref={titleRef}
            id="map-from-area-name"
            type="text"
            value={title}
            placeholder="Untitled map"
            onChange={(event) => setTitle(event.target.value)}
          />
        </div>
        <p className="field-hint">
          Drag a box over the part to zoom in on. The new map starts as a scaled-up copy of the shapes inside, and this
          map gets a pin to it. After that, each map is edited on its own.
        </p>

        <div className="drawing-stage">
          <div
            className="drawing-canvas"
            style={{
              aspectRatio: `${width} / ${height}`,
              width: `min(100cqw, calc(100cqh * ${width / height}))`,
            }}
          >
            <DrawingArt drawing={drawing} />
            <svg
              ref={overlayRef}
              className="map-area-overlay"
              viewBox={`0 0 ${width} ${height}`}
              preserveAspectRatio="none"
              aria-label="Drag a box over the part to zoom in on"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={() => setDrag(undefined)}
            >
              {shown && (
                <>
                  <path
                    className="map-area-shade"
                    fillRule="evenodd"
                    d={`M0 0H${width}V${height}H0Z M${shown.x} ${shown.y}h${shown.width}v${shown.height}h${-shown.width}Z`}
                  />
                  <rect
                    className="drawing-selection"
                    x={shown.x}
                    y={shown.y}
                    width={shown.width}
                    height={shown.height}
                  />
                </>
              )}
            </svg>
            {pins.map((pin) => (
              <span key={pin.id} className="drawing-pin" style={{ left: `${pin.x}%`, top: `${pin.y}%` }}>
                {pinLabel(pin)}
              </span>
            ))}
          </div>
        </div>

        {box && copyable.length > 0 ? (
          <label className="map-area-copy">
            <input type="checkbox" checked={copyPins} onChange={(event) => setCopyPins(event.target.checked)} />
            {copyable.length === 1
              ? 'Copy the pin in this area to the new map'
              : `Copy the ${copyable.length} pins in this area to the new map`}
          </label>
        ) : (
          <p className="muted map-area-copy">
            {box ? '' : tooSmall ? 'That box is too small. Drag a bigger one.' : 'No area chosen yet.'}
          </p>
        )}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}

        <div className="dialog-buttons">
          <button type="button" className="small-button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="primary-button" disabled={!box || busy}>
            Create map
          </button>
        </div>
      </form>
    </dialog>
  );
}
