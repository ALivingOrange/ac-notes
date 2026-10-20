import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import {
  clampView,
  fitView,
  isZoomedOut,
  minScale,
  panBy,
  zoomAt,
  type Point,
  type Size,
  type View,
} from '../lib/mapView';
import type { LoadedImage } from './useMapImage';

/** A pointer has to move this far (in pixels) before a press counts as a drag instead of a click. */
const DRAG_THRESHOLD_PX = 4;

/** How much scrolling (in pixels) past the minimum zoom it takes to zoom out to the parent map. */
const ZOOM_OUT_SCROLL_PX = 300;

/** A pause this long (ms) between wheel events starts a new scroll gesture. */
const WHEEL_GESTURE_GAP_MS = 400;

/** A press on the map that hasn't been released yet. */
export interface Gesture {
  pointerId: number;
  start: Point;
  last: Point;
  dragging: boolean;
  /** Set when the press started on a pin. */
  pinId?: string;
}

/** A pointer move during a drag: where the pointer is in the viewport, and how far it moved since the last one. */
export interface DragStep {
  point: Point;
  dx: number;
  dy: number;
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

interface MapGestureOptions {
  image: LoadedImage;
  /** The view to start from instead of fitting the image (coming back from a note). */
  restoredView?: View;
  /** Called after scrolling out past the minimum zoom. Undefined when there is nothing to zoom out to. */
  onZoomOut?: () => void;
}

/**
 * The map's viewport: its size, the view (pan and zoom) of the image in it,
 * wheel zoom, and telling clicks from drags. The math is in lib/mapView.ts.
 *
 * Every press is either a click or a drag, never both: `startGesture` on
 * pointer down, `moveGesture` on move (it returns a step only once the press
 * has moved past a few pixels), `endGesture` on release, whose `dragging`
 * says which it was. Attach `viewportRef` to the element the map is drawn in.
 */
export function useMapGestures({ image, restoredView, onZoomOut }: MapGestureOptions) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState<Size>();
  /** The viewport's top-left corner on screen, in client pixels. */
  const [viewportAt, setViewportAt] = useState<Point>();
  const [view, setView] = useState<View>();
  // The latest view, for event listeners and the map page (see MapViewerHandle).
  const viewRef = useRef(view);
  const gestureRef = useRef<Gesture | undefined>(undefined);
  /** 0–1: how close a scroll past the minimum zoom is to zooming out. */
  const [overscroll, setOverscroll] = useState(0);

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

  function startGesture(event: PointerEvent<HTMLElement>, pinId?: string) {
    if (event.button !== 0 || !viewportRef.current) return;
    const point = pointIn(viewportRef.current, event);
    gestureRef.current = { pointerId: event.pointerId, start: point, last: point, dragging: false, pinId };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  /** Advances the gesture; returns the pointer position once the press has become a drag. */
  function moveGesture(event: PointerEvent<HTMLElement>): DragStep | undefined {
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

  /** Ends the press and returns it (undefined if it wasn't this pointer's). */
  function endGesture(event: PointerEvent<HTMLElement>): Gesture | undefined {
    const gesture = gestureRef.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return undefined;
    gestureRef.current = undefined;
    return gesture;
  }

  /** Pans the map while a press on it is dragged. */
  function panWithGesture(event: PointerEvent<HTMLElement>) {
    const step = moveGesture(event);
    if (step) updateView((current, size) => panBy(current, step.dx, step.dy, size, image));
  }

  /** The pin that the current press started on, if any. */
  const gesturePinId = () => gestureRef.current?.pinId;

  return {
    viewportRef,
    viewport,
    viewportAt,
    view,
    viewRef,
    overscroll,
    startGesture,
    moveGesture,
    endGesture,
    panWithGesture,
    gesturePinId,
  };
}
