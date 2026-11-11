import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import {
  clampView,
  deltaPixels,
  fitView,
  isZoomedIn,
  isZoomedOut,
  minScale,
  panBy,
  panStep,
  wheelAction,
  wheelZoomFactor,
  zoomAt,
  zoomStep,
  type PanDirection,
  type Point,
  type ScrollMode,
  type Size,
  type View,
} from '../lib/mapView';
import type { LoadedImage } from './useMapImage';

/** A pointer has to move this far (in pixels) before a press counts as a drag instead of a click. */
const DRAG_THRESHOLD_PX = 4;

/** How much scrolling (in pixels) past the minimum or maximum zoom it takes to zoom out, or into a pin. */
export const OVERSCROLL_PX = 300;

/** A pause this long (ms) between wheel events starts a new scroll gesture. */
export const WHEEL_GESTURE_GAP_MS = 400;

/** Scrolling past the zoom limits, on the way to zooming out of the map or into one of its pins. */
export interface Overscroll {
  direction: 'in' | 'out';
  /** 0–1: how close the scroll is to going there. */
  progress: number;
  /** Zooming in: the pin it would open. */
  target?: ZoomInTarget;
}

/** A pin that scrolling in past the maximum zoom would open. */
export interface ZoomInTarget {
  pinId: string;
  /** Where the pin is drawn, in viewport pixels. */
  at: Point;
}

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

/** Scrolling past a zoom limit so far in this gesture. */
interface WheelState {
  /** Pixels scrolled past the limit. */
  amount: number;
  direction?: 'in' | 'out';
  /** Zooming in: the pin it would open. */
  pinId?: string;
  /** When the last wheel event came. */
  lastTime: number;
  /** Clears the overscroll once the scrolling stops. */
  resetTimer: number;
}

function pointIn(element: Element, event: { clientX: number; clientY: number }): Point {
  const rect = element.getBoundingClientRect();
  return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

/** Wheel deltas come in pixels, lines, or pages depending on the device. */
export function wheelPixels(event: WheelEvent, pageHeight: number): number {
  return deltaPixels(event.deltaY, event.deltaMode, pageHeight);
}

interface MapGestureOptions {
  image: LoadedImage;
  /** What scrolling does (the Maps setting). Ctrl+scroll always zooms. */
  scrollMode: ScrollMode;
  /** The view to start from instead of fitting the image (coming back from a note). */
  restoredView?: View;
  /** Called after scrolling out past the minimum zoom. Undefined when there is nothing to zoom out to. */
  onZoomOut?: () => void;
  /**
   * The pin to open when scrolling in past the maximum zoom with the mouse at
   * `point` (a viewport point) while the map is drawn with `view`, if any.
   * Undefined when scrolling in never opens a pin.
   */
  findZoomInTarget?: (point: Point, view: View) => ZoomInTarget | undefined;
  /**
   * A pin that any scroll in opens at once, at any zoom (a map pin opened
   * into its bubble, or a note pin showing its preview). Undefined when there
   * is none, or scrolling never opens pins.
   */
  openOnScrollPinId?: string;
  /** Called with the pin after scrolling in past the maximum zoom, or on `openOnScrollPinId`. */
  onZoomIn?: (pinId: string) => void;
}

/**
 * The map's viewport: its size, the view (pan and zoom) of the image in it,
 * the scroll wheel, step zooming and panning for buttons and keys, and telling
 * clicks from drags. The math is in lib/mapView.ts.
 *
 * The wheel zooms or pans as `scrollMode` says (see `wheelAction`). Zooming
 * by wheel past the zoom limits builds up `overscroll`: out past the minimum
 * zoom it ends in `onZoomOut`, in past the maximum it ends in `onZoomIn`
 * with the pin nearest the mouse (see `findZoomInTarget`). Zooming in by
 * wheel on `openOnScrollPinId` goes straight to `onZoomIn`. The step
 * functions (`zoomByStep`, `panByStep`, `fit`) stop at the limits and never
 * navigate.
 *
 * Every press is either a click or a drag, never both: `startGesture` on
 * pointer down, `moveGesture` on move (it returns a step only once the press
 * has moved past a few pixels), `endGesture` on release, whose `dragging`
 * says which it was. Attach `viewportRef` to the element the map is drawn in.
 */
export function useMapGestures({
  image,
  scrollMode,
  restoredView,
  onZoomOut,
  findZoomInTarget,
  openOnScrollPinId,
  onZoomIn,
}: MapGestureOptions) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [viewport, setViewport] = useState<Size>();
  /** The viewport's top-left corner on screen, in client pixels. */
  const [viewportAt, setViewportAt] = useState<Point>();
  const [view, setView] = useState<View>();
  // The latest view, for event listeners and the map page (see MapViewerHandle).
  const viewRef = useRef(view);
  const gestureRef = useRef<Gesture | undefined>(undefined);
  const [overscroll, setOverscroll] = useState<Overscroll>();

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
  const wheelStateRef = useRef<WheelState>({ amount: 0, lastTime: 0, resetTimer: 0 });
  // The latest callbacks, so the listener isn't re-attached on every render.
  const callbacksRef = useRef({ onZoomOut, findZoomInTarget, openOnScrollPinId, onZoomIn, scrollMode });
  useEffect(() => {
    callbacksRef.current = { onZoomOut, findZoomInTarget, openOnScrollPinId, onZoomIn, scrollMode };
  });
  useEffect(() => {
    const element = viewportRef.current;
    if (!element || !viewport) return;
    const state = wheelStateRef.current;

    function resetOverscroll() {
      window.clearTimeout(state.resetTimer);
      state.amount = 0;
      state.direction = undefined;
      state.pinId = undefined;
      setOverscroll(undefined);
    }

    /** Adds `pixels` of scrolling past a zoom limit; returns true once there has been enough to go. */
    function buildOverscroll(pixels: number, direction: 'in' | 'out', target?: ZoomInTarget): boolean {
      // Turning around, or moving the mouse to another pin, starts over.
      if (state.direction !== direction || state.pinId !== target?.pinId) state.amount = 0;
      state.direction = direction;
      state.pinId = target?.pinId;
      state.amount += pixels;
      window.clearTimeout(state.resetTimer);
      if (state.amount >= OVERSCROLL_PX) {
        resetOverscroll();
        return true;
      }
      setOverscroll({ direction, progress: state.amount / OVERSCROLL_PX, target });
      state.resetTimer = window.setTimeout(resetOverscroll, WHEEL_GESTURE_GAP_MS);
      return false;
    }

    const handleWheel = (event: WheelEvent) => {
      // Also keeps Ctrl+wheel and a pinch from zooming the whole page.
      event.preventDefault();
      const current = viewRef.current;
      if (!current || !viewport) return;
      if (event.timeStamp - state.lastTime > WHEEL_GESTURE_GAP_MS) state.amount = 0;
      state.lastTime = event.timeStamp;

      const { onZoomOut, findZoomInTarget, openOnScrollPinId, onZoomIn, scrollMode } = callbacksRef.current;
      const action = wheelAction(event, scrollMode, viewport);
      if (action.kind === 'pan') {
        resetOverscroll();
        const next = panBy(current, action.dx, action.dy, viewport, image);
        viewRef.current = next;
        setView(next);
        return;
      }
      const delta = action.amount;
      const anchor = pointIn(element, event);
      if (delta < 0 && openOnScrollPinId && onZoomIn) {
        resetOverscroll();
        onZoomIn(openOnScrollPinId);
        return;
      }
      if (delta > 0 && isZoomedOut(current, viewport, image)) {
        // Scrolling out past the minimum zoom: build up towards zooming out to the parent.
        if (!onZoomOut) return;
        if (buildOverscroll(delta, 'out')) onZoomOut();
        return;
      }
      if (delta < 0 && isZoomedIn(current, viewport, image)) {
        // Scrolling in past the maximum zoom: build up towards opening the pin nearest the mouse.
        const target = findZoomInTarget?.(anchor, current);
        if (!target || !onZoomIn) {
          resetOverscroll();
          return;
        }
        if (buildOverscroll(-delta, 'in', target)) onZoomIn(target.pinId);
        return;
      }

      resetOverscroll();
      const next = zoomAt(current, wheelZoomFactor(delta), anchor, viewport, image);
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

  /** One zoom step about the middle of the viewport (zoom buttons, + and − keys). */
  function zoomByStep(direction: 'in' | 'out') {
    updateView((current, size) => zoomStep(current, direction, size, image));
  }

  /** One pan step (arrow keys). */
  function panByStep(direction: PanDirection) {
    updateView((current, size) => panStep(current, direction, size, image));
  }

  /** The whole image, zoomed all the way out. */
  function fit() {
    updateView((_current, size) => fitView(size, image));
  }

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
    zoomByStep,
    panByStep,
    fit,
  };
}
