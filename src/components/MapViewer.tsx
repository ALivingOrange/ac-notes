import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type Ref,
} from 'react';
import { createPin, updatePin } from '../db/pins';
import { isLinkRef, type CampaignMap, type LinkRef, type Note, type Pin, type TemplateType } from '../db/schema';
import { useActionError } from '../hooks/useActionError';
import { useLinkHover } from '../hooks/useLinkHover';
import { useMapImage, type LoadedImage } from '../hooks/useMapImage';
import type { LinkOption } from '../lib/linkOptions';
import {
  clearMapTransition,
  peekMapTransition,
  prefersReducedMotion,
  type MapScreenView,
  type MapTransition,
} from '../lib/mapTransition';
import { pinPointingTo } from '../lib/mapNavigation';
import {
  clampView,
  drawnSize,
  fitView,
  isZoomedOut,
  minScale,
  panBy,
  percentToViewport,
  pixelToPercent,
  viewportToPercent,
  zoomAt,
  type Point,
  type Size,
  type View,
} from '../lib/mapView';
import type { TitleLookup } from '../lib/noteSummary';
import { ActionErrorText } from './ActionErrorText';
import { HoverCard } from './HoverCard';
import { MapBackdrop } from './MapBackdrop';
import { MapGhost } from './MapGhost';
import { NotePreview } from './NotePreview';
import { isBrokenPin, PinEditor, pinLabel } from './PinEditor';
import { TargetSearch } from './TargetSearch';

/** A pointer has to move this far (in pixels) before a press counts as a drag instead of a click. */
const DRAG_THRESHOLD_PX = 4;

/** How much scrolling (in pixels) past the minimum zoom it takes to zoom out to the parent map. */
const ZOOM_OUT_SCROLL_PX = 300;

/** A pause this long (ms) between wheel events starts a new scroll gesture. */
const WHEEL_GESTURE_GAP_MS = 400;

// Keep in sync with .pin-popover in index.css.
const POPOVER_WIDTH_PX = 288;
const POPOVER_HEIGHT_PX = 320;

/**
 * The map is on its way out: blurring in place while a note opened from one
 * of its pins pops up over it, or holding still while the next map's image
 * loads (the next page then fades it out over the new map).
 */
export type Leaving = 'blur' | 'hold';

/** Lets the map page ask how the map is drawn right now. */
export interface MapViewerHandle {
  screenView(): MapScreenView | undefined;
}

type Popover = { kind: 'create'; at: Point } | { kind: 'edit'; pinId: string };

/** A press on the map that hasn't been released yet. */
interface Gesture {
  pointerId: number;
  start: Point;
  last: Point;
  dragging: boolean;
  /** Set when the press started on a pin. */
  pinId?: string;
}

export interface MapViewerProps {
  map: CampaignMap;
  image: LoadedImage;
  pins: Pin[];
  /** The map to zoom out to, drawn blurred behind this one. */
  parent?: { mapId: string; image: LoadedImage | null | undefined; pin?: Pin };
  notesById: ReadonlyMap<string, Note>;
  mapsById: ReadonlyMap<string, CampaignMap>;
  titleOf: TitleLookup;
  targetOptions: LinkOption[];
  /** Title of the location note whose region map this is; new notes made from pins start out there. */
  mapLocationTitle?: string;
  leaving?: Leaving;
  /** Undefined when there is nothing to zoom out to. */
  onZoomOut?: () => void;
  /** Follows a working pin: opens its note, enters its map, or opens its web link. */
  onFollowPin: (pin: Pin) => void;
  onCreateNote: (title: string, template: TemplateType) => Promise<LinkRef>;
  onCreateMap: (title: string, onCreated: (target: LinkRef) => void) => void;
  ref?: Ref<MapViewerHandle>;
}

function pointIn(element: Element, event: { clientX: number; clientY: number }): Point {
  const rect = element.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

/** Wheel deltas come in pixels, lines, or pages depending on the device. */
function wheelPixels(event: WheelEvent, pageHeight: number): number {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) return event.deltaY * 16;
  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) return event.deltaY * pageHeight;
  return event.deltaY;
}

function isTyping(target: EventTarget | null): boolean {
  return target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName));
}

/**
 * Pan (drag), zoom (wheel), and pins on one map image. Clicking empty space on
 * the image drops a pin; a press that turned into a drag never does anything
 * else. Clicking outside the image, Escape, or scrolling out past the minimum
 * zoom calls `onZoomOut`.
 */
export function MapViewer({
  map,
  image,
  pins,
  parent,
  notesById,
  mapsById,
  titleOf,
  targetOptions,
  mapLocationTitle,
  leaving,
  onZoomOut,
  onFollowPin,
  onCreateNote,
  onCreateMap,
  ref,
}: MapViewerProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState<Size>();
  /** The viewport's top-left corner on screen, in client pixels. */
  const [viewportAt, setViewportAt] = useState<Point>();
  const [view, setView] = useState<View>();
  const viewRef = useRef(view);
  const gestureRef = useRef<Gesture | undefined>(undefined);
  /** Set when a press on a pin became a drag, so the click that follows is ignored. */
  const draggedPinRef = useRef(false);
  const [dragged, setDragged] = useState<{ pinId: string; at: Point }>();
  const [popover, setPopover] = useState<Popover>();
  const [entering, setEntering] = useState<MapTransition | undefined>(() =>
    prefersReducedMotion() ? undefined : peekMapTransition({ kind: 'map', id: map.id }),
  );
  // From another map: it is drawn on top where it was, and fades out as this one zooms in under it.
  const ghost =
    entering?.from.kind === 'map' && entering.mapView?.mapId === entering.from.id ? entering.mapView : undefined;
  const ghostImage = useMapImage(ghost?.mapId);
  /** Back from a note opened from a pin here: the view the map had when the note opened. */
  const [restoredView] = useState(() => {
    const transition = peekMapTransition({ kind: 'map', id: map.id });
    return transition?.from.kind === 'note' && transition.mapView?.mapId === map.id ? transition.mapView.view : undefined;
  });
  /** 0–1: how close a scroll past the minimum zoom is to zooming out. */
  const [overscroll, setOverscroll] = useState(0);
  const action = useActionError();
  const { hovered, handlers: hoverHandlers } = useLinkHover();

  useEffect(() => clearMapTransition(), []);

  useImperativeHandle(ref, () => ({
    screenView() {
      const element = viewportRef.current;
      const current = viewRef.current;
      if (!element || !current) return undefined;
      const rect = element.getBoundingClientRect();
      return {
        mapId: map.id,
        view: current,
        viewportAt: { x: rect.left, y: rect.top },
        viewportSize: { width: rect.width, height: rect.height },
        backdrop: parent?.image
          ? { mapId: parent.mapId, center: parent.pin && { x: parent.pin.x, y: parent.pin.y } }
          : undefined,
      };
    },
  }));

  /** Every view change goes through here, so event listeners can read the latest view from the ref. */
  function updateView(change: (current: View, viewport: Size) => View) {
    const current = viewRef.current;
    if (!current || !viewport) return;
    const next = change(current, viewport);
    viewRef.current = next;
    setView(next);
  }

  // Track the viewport's size; fit the image the first time, and keep it fitted or in bounds after.
  useLayoutEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const measure = () => {
      const size = { width: element.clientWidth, height: element.clientHeight };
      if (size.width === 0 || size.height === 0) return;
      setViewport(size);
      const rect = element.getBoundingClientRect();
      setViewportAt({ x: rect.left, y: rect.top });
      let current = viewRef.current;
      if (!current && restoredView) current = clampView(restoredView, size, image);
      const next =
        !current || current.scale <= minScale(size, image) ? fitView(size, image) : clampView(current, size, image);
      viewRef.current = next;
      setView(next);
    };
    // Measure now, so the map is in the first frame; the observer's first call comes a frame late.
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [image, restoredView]);

  // Wheel zoom. Attached by hand because React's wheel listener can't call preventDefault.
  const wheelStateRef = useRef({ overscroll: 0, lastTime: 0, resetTimer: 0 });
  const onZoomOutRef = useRef(onZoomOut);
  useEffect(() => {
    onZoomOutRef.current = onZoomOut;
  });
  useEffect(() => {
    const element = viewportRef.current;
    if (!element || !viewport) return;
    const state = wheelStateRef.current;

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      const current = viewRef.current;
      if (!current || !viewport) return;
      if (event.timeStamp - state.lastTime > WHEEL_GESTURE_GAP_MS) state.overscroll = 0;
      state.lastTime = event.timeStamp;

      const delta = wheelPixels(event, viewport.height);
      if (delta > 0 && isZoomedOut(current, viewport, image)) {
        // Scrolling out past the minimum zoom: build up towards zooming out to the parent.
        if (!onZoomOutRef.current) return;
        state.overscroll += delta;
        window.clearTimeout(state.resetTimer);
        if (state.overscroll >= ZOOM_OUT_SCROLL_PX) {
          state.overscroll = 0;
          setOverscroll(0);
          onZoomOutRef.current();
          return;
        }
        setOverscroll(state.overscroll / ZOOM_OUT_SCROLL_PX);
        state.resetTimer = window.setTimeout(() => {
          state.overscroll = 0;
          setOverscroll(0);
        }, WHEEL_GESTURE_GAP_MS);
        return;
      }

      state.overscroll = 0;
      setOverscroll(0);
      const anchor = pointIn(element, event);
      const next = zoomAt(current, Math.exp(-delta * 0.0015), anchor, viewport, image);
      viewRef.current = next;
      setView(next);
    };

    element.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      element.removeEventListener('wheel', handleWheel);
      window.clearTimeout(state.resetTimer);
    };
  }, [viewport, image]);

  // Escape closes the pin popover, or else zooms out. Typing in a field or a dialog is left alone.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.defaultPrevented || isTyping(event.target)) return;
      if (event.target instanceof Element && event.target.closest('dialog')) return;
      if (popover) {
        setPopover(undefined);
      } else if (onZoomOut) {
        event.preventDefault();
        onZoomOut();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [popover, onZoomOut]);

  // ---------------------------------------------------------------------------
  // Pointer handling: one press is either a click or a drag, never both.
  // ---------------------------------------------------------------------------

  function startGesture(event: PointerEvent<HTMLElement>, pinId?: string) {
    if (event.button !== 0 || !viewportRef.current) return;
    const point = pointIn(viewportRef.current, event);
    gestureRef.current = { pointerId: event.pointerId, start: point, last: point, dragging: false, pinId };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  /** Advances the gesture; returns the pointer position once the press has become a drag. */
  function moveGesture(event: PointerEvent<HTMLElement>): { point: Point; dx: number; dy: number } | undefined {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId || !viewportRef.current) return undefined;
    const point = pointIn(viewportRef.current, event);
    if (!gesture.dragging && Math.hypot(point.x - gesture.start.x, point.y - gesture.start.y) < DRAG_THRESHOLD_PX) {
      return undefined;
    }
    gesture.dragging = true;
    const step = { point, dx: point.x - gesture.last.x, dy: point.y - gesture.last.y };
    gesture.last = point;
    return step;
  }

  function endGesture(event: PointerEvent<HTMLElement>): Gesture | undefined {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return undefined;
    gestureRef.current = undefined;
    return gesture;
  }

  function handleViewportPointerMove(event: PointerEvent<HTMLDivElement>) {
    const step = moveGesture(event);
    if (step) updateView((current, size) => panBy(current, step.dx, step.dy, size, image));
  }

  function handleViewportPointerUp(event: PointerEvent<HTMLDivElement>) {
    const gesture = endGesture(event);
    if (!gesture || gesture.dragging || !view) return;
    // A plain click.
    if (popover) {
      setPopover(undefined);
      return;
    }
    const at = viewportToPercent(gesture.start, image, view);
    if (at) {
      setPopover({ kind: 'create', at });
    } else if (onZoomOut) {
      onZoomOut(); // the blurred border around the image
    }
  }

  function handlePinPointerDown(event: PointerEvent<HTMLButtonElement>, pin: Pin) {
    event.stopPropagation(); // don't start panning the map
    draggedPinRef.current = false;
    startGesture(event, pin.id);
  }

  function handlePinPointerMove(event: PointerEvent<HTMLButtonElement>) {
    const step = moveGesture(event);
    const pinId = gestureRef.current?.pinId;
    if (!step || !pinId || !view) return;
    draggedPinRef.current = true;
    const offset = { x: step.point.x - view.x, y: step.point.y - view.y };
    setDragged({ pinId, at: pixelToPercent(offset, drawnSize(image, view)) });
  }

  async function handlePinPointerUp(event: PointerEvent<HTMLButtonElement>) {
    const gesture = endGesture(event);
    if (!gesture?.dragging || !gesture.pinId || !dragged) return;
    try {
      await updatePin(gesture.pinId, dragged.at);
    } finally {
      setDragged(undefined);
    }
  }

  function handlePinClick(pin: Pin) {
    // The click that ends a drag isn't a click on the pin.
    if (draggedPinRef.current) {
      draggedPinRef.current = false;
      return;
    }
    if (isBrokenPin(pin, titleOf)) {
      setPopover({ kind: 'edit', pinId: pin.id });
    } else {
      followPin(pin);
    }
  }

  function followPin(pin: Pin) {
    setPopover(undefined);
    onFollowPin(pin);
  }

  // ---------------------------------------------------------------------------
  // Creating pins
  // ---------------------------------------------------------------------------

  function addPin(at: Point, target: LinkRef) {
    setPopover(undefined);
    action.run(() => createPin({ mapId: map.id, x: at.x, y: at.y, target }));
  }

  // ---------------------------------------------------------------------------
  // Rendering
  // ---------------------------------------------------------------------------

  const ready = view && viewport;
  const pinPosition = (pin: Pin): Point => (dragged?.pinId === pin.id ? dragged.at : pin);
  const pinStyle = (at: Point): CSSProperties | undefined => {
    if (!view) return undefined;
    const position = percentToViewport(at, image, view);
    return { left: position.x, top: position.y };
  };
  const editedPin = popover?.kind === 'edit' ? pins.find((pin) => pin.id === popover.pinId) : undefined;

  function popoverStyle(at: Point): CSSProperties | undefined {
    if (!view || !viewport) return undefined;
    const anchor = percentToViewport(at, image, view);
    const fitsRight = anchor.x + 16 + POPOVER_WIDTH_PX <= viewport.width;
    const left = fitsRight ? anchor.x + 16 : Math.max(8, anchor.x - 16 - POPOVER_WIDTH_PX);
    const top = Math.max(8, Math.min(anchor.y - 24, viewport.height - POPOVER_HEIGHT_PX));
    return { left, top };
  }

  const backFromNote = entering?.from.kind === 'note' && entering.pin?.mapId === map.id;
  // The note's backdrop is only this map, so the parent map around it fades out as this one blurs, and back in after.
  let parentClass: string | undefined;
  if (leaving === 'blur') parentClass = 'map-backdrop-fading-out';
  else if (backFromNote) parentClass = 'map-backdrop-fading-in';

  // Animation origins, in viewport pixels.
  let layerClass = 'map-layer';
  let layerOrigin: Point | undefined;
  if (ready && leaving) {
    layerClass += ` map-leaving-${leaving}`;
  } else if (ready && backFromNote) {
    layerClass += ' map-entering-unblur'; // back from a note that was shown over this map
  } else if (ready && entering) {
    layerClass += entering.direction === 'in' ? ' map-entering-in' : ' map-entering-out';
    // Zooming in: grow out of the pin that was clicked, where it was on screen.
    if (entering.direction === 'in' && ghost && ghostImage && viewportAt && entering.pin?.mapId === ghost.mapId) {
      const pinInOldViewport = percentToViewport(entering.pin, ghostImage, ghost.view);
      layerOrigin = {
        x: ghost.viewportAt.x + pinInOldViewport.x - viewportAt.x,
        y: ghost.viewportAt.y + pinInOldViewport.y - viewportAt.y,
      };
    }
    // Zooming out: start zoomed in on the pin that leads to the map or note we came from.
    let fromPin: Pin | undefined;
    if (entering.direction === 'out' && entering.pin?.mapId === map.id) fromPin = entering.pin;
    else if (entering.direction === 'out' && entering.from.kind === 'map') fromPin = pinPointingTo(pins, entering.from.id);
    if (fromPin) layerOrigin = percentToViewport(fromPin, image, view);
  }
  const layerStyle: CSSProperties = {
    transformOrigin: layerOrigin ? `${layerOrigin.x}px ${layerOrigin.y}px` : undefined,
    transform: overscroll > 0 ? `scale(${1 - overscroll * 0.12})` : undefined,
  };

  const hoveredNote = hovered?.kind === 'note' && !dragged && !popover ? notesById.get(hovered.id) : undefined;
  const parentImage = parent?.image;

  return (
    <div className="map-viewer">
      <div
        ref={viewportRef}
        className={onZoomOut ? 'map-viewport map-viewport-has-parent' : 'map-viewport'}
        onPointerDown={(event) => startGesture(event)}
        onPointerMove={handleViewportPointerMove}
        onPointerUp={handleViewportPointerUp}
        onPointerCancel={(event) => endGesture(event)}
      >
        {parentImage && <MapBackdrop image={parentImage} center={parent.pin} className={parentClass} />}
        {entering && ghost && (
          <MapGhost
            screen={ghost}
            leaving={ready ? entering.direction : undefined}
            towards={entering.pin?.mapId === ghost.mapId ? entering.pin : undefined}
            into={entering.direction === 'out' ? layerOrigin : undefined}
          />
        )}
        {ready && (
          <div className={layerClass} style={layerStyle} onAnimationEnd={() => setEntering(undefined)}>
            <img
              className="map-image"
              src={image.url}
              alt={map.title}
              draggable={false}
              style={{
                width: image.width,
                height: image.height,
                transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
              }}
            />
            <div className="map-pins" {...hoverHandlers}>
              {[...pins]
                .sort((a, b) => a.y - b.y || a.x - b.x || a.id.localeCompare(b.id))
                .map((pin) => {
                  const broken = isBrokenPin(pin, titleOf);
                  const kind = broken ? 'broken' : isLinkRef(pin.target) ? pin.target.kind : 'url';
                  const label = pinLabel(pin, titleOf);
                  return (
                    <button
                      key={pin.id}
                      type="button"
                      className={`map-pin map-pin-${kind}${dragged?.pinId === pin.id ? ' map-pin-dragging' : ''}`}
                      style={pinStyle(pinPosition(pin))}
                      data-note-id={kind === 'note' && isLinkRef(pin.target) ? pin.target.id : undefined}
                      aria-label={broken ? `${label}, broken pin` : `${label}, ${kind === 'url' ? 'web link' : kind}`}
                      title={kind === 'map' ? `Zoom into ${label}` : broken ? 'Click to fix' : undefined}
                      onPointerDown={(event) => handlePinPointerDown(event, pin)}
                      onPointerMove={handlePinPointerMove}
                      onPointerUp={(event) => action.run(() => handlePinPointerUp(event))}
                      onPointerCancel={(event) => {
                        endGesture(event);
                        setDragged(undefined);
                      }}
                      onClick={() => handlePinClick(pin)}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        setPopover({ kind: 'edit', pinId: pin.id });
                      }}
                    >
                      <span className="map-pin-marker" aria-hidden="true" />
                      <span className="map-pin-label">{label}</span>
                    </button>
                  );
                })}
              {popover?.kind === 'create' && (
                <span className="map-pin map-pin-draft" style={pinStyle(popover.at)} aria-hidden="true">
                  <span className="map-pin-marker" />
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {popover?.kind === 'create' && (
        <div
          className="pin-popover"
          role="dialog"
          aria-label="New pin"
          style={popoverStyle(popover.at)}
        >
          <TargetSearch
            options={targetOptions}
            mapLocationTitle={mapLocationTitle}
            onPick={(target) => addPin(popover.at, target)}
            onCreateNote={(title, template) => {
              const at = popover.at;
              action.run(() => onCreateNote(title, template).then((target) => addPin(at, target)));
            }}
            onCreateMap={(title) => {
              const at = popover.at;
              setPopover(undefined);
              onCreateMap(title, (target) => addPin(at, target));
            }}
            onCancel={() => setPopover(undefined)}
          />
        </div>
      )}
      {editedPin && (
        <div
          className="pin-popover"
          role="dialog"
          aria-label="Edit pin"
          style={popoverStyle(editedPin)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.stopPropagation();
              setPopover(undefined);
            }
          }}
        >
          <PinEditor
            key={editedPin.id}
            pin={editedPin}
            titleOf={titleOf}
            targetOptions={targetOptions}
            mapLocationTitle={mapLocationTitle}
            onCreateNote={onCreateNote}
            onCreateMap={onCreateMap}
            onOpen={followPin}
            onClose={() => setPopover(undefined)}
          />
        </div>
      )}

      {hovered && hoveredNote && (
        <HoverCard anchor={hovered.rect}>
          <NotePreview note={hoveredNote} notesById={notesById} mapsById={mapsById} titleOf={titleOf} />
        </HoverCard>
      )}

      <ActionErrorText error={action.error} className="map-error" />
      <p className="map-hint">
        Click to add a pin · Drag to pan · Scroll to zoom · Right-click a pin to edit it
        {onZoomOut && ' · Esc or click outside the map to zoom out'}
      </p>
    </div>
  );
}
