// Geometry for the map viewer. Pins are stored as percentages of the image
// (invariant 3); these functions convert them to and from pixels at whatever
// size the image is drawn, and handle panning and zooming.

export interface Size {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

/**
 * How the image is drawn inside the viewport: its top-left corner sits at
 * (x, y) viewport pixels, and it is drawn at `scale` times its natural size.
 */
export interface View {
  x: number;
  y: number;
  scale: number;
}

/** Space left around the image when it is zoomed all the way out, in pixels. */
export const FIT_PADDING_PX = 48;

/** How far past "fits the viewport" the user can zoom in. */
export const MAX_ZOOM_FACTOR = 4;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** A position in percent (0–100) of the image, converted to pixels for an image drawn at `size`. */
export function percentToPixel(percent: Point, size: Size): Point {
  return { x: (percent.x / 100) * size.width, y: (percent.y / 100) * size.height };
}

/** A pixel position on an image drawn at `size`, converted to percent and clamped to 0–100. */
export function pixelToPercent(pixel: Point, size: Size): Point {
  return {
    x: clamp((pixel.x / size.width) * 100, 0, 100),
    y: clamp((pixel.y / size.height) * 100, 0, 100),
  };
}

/** The image's size on screen. */
export function drawnSize(image: Size, view: View): Size {
  return { width: image.width * view.scale, height: image.height * view.scale };
}

/** Where a pin (in percent) appears in the viewport, in pixels. */
export function percentToViewport(percent: Point, image: Size, view: View): Point {
  const offset = percentToPixel(percent, drawnSize(image, view));
  return { x: view.x + offset.x, y: view.y + offset.y };
}

/** The percent position under a viewport point, or undefined if the point is outside the image. */
export function viewportToPercent(point: Point, image: Size, view: View): Point | undefined {
  const size = drawnSize(image, view);
  const offset = { x: point.x - view.x, y: point.y - view.y };
  if (offset.x < 0 || offset.y < 0 || offset.x > size.width || offset.y > size.height) return undefined;
  return pixelToPercent(offset, size);
}

/** The smallest zoom: the whole image fits in the viewport with padding around it. */
export function minScale(viewport: Size, image: Size): number {
  const width = Math.max(1, viewport.width - 2 * FIT_PADDING_PX);
  const height = Math.max(1, viewport.height - 2 * FIT_PADDING_PX);
  return Math.min(width / image.width, height / image.height);
}

export function maxScale(viewport: Size, image: Size): number {
  return Math.max(1, minScale(viewport, image) * MAX_ZOOM_FACTOR);
}

/** The whole image, centered and zoomed all the way out. */
export function fitView(viewport: Size, image: Size): View {
  const scale = minScale(viewport, image);
  return {
    scale,
    x: (viewport.width - image.width * scale) / 2,
    y: (viewport.height - image.height * scale) / 2,
  };
}

/**
 * Keeps the image on screen. Along an axis where it is smaller than the
 * viewport it is centered; where it is larger, its edges can't be pulled
 * further in than the fit padding.
 */
export function clampView(view: View, viewport: Size, image: Size): View {
  const scale = clamp(view.scale, minScale(viewport, image), maxScale(viewport, image));
  const size = drawnSize(image, { ...view, scale });
  const clampAxis = (position: number, drawn: number, available: number) =>
    drawn + 2 * FIT_PADDING_PX <= available
      ? (available - drawn) / 2
      : clamp(position, available - drawn - FIT_PADDING_PX, FIT_PADDING_PX);
  return {
    scale,
    x: clampAxis(view.x, size.width, viewport.width),
    y: clampAxis(view.y, size.height, viewport.height),
  };
}

/** Zooms by `factor`, keeping the image point under `anchor` (a viewport point) where it is. */
export function zoomAt(view: View, factor: number, anchor: Point, viewport: Size, image: Size): View {
  const scale = clamp(view.scale * factor, minScale(viewport, image), maxScale(viewport, image));
  const applied = scale / view.scale;
  return clampView(
    { scale, x: anchor.x - (anchor.x - view.x) * applied, y: anchor.y - (anchor.y - view.y) * applied },
    viewport,
    image,
  );
}

export function isZoomedOut(view: View, viewport: Size, image: Size): boolean {
  return view.scale <= minScale(viewport, image) * 1.0001;
}

export function isZoomedIn(view: View, viewport: Size, image: Size): boolean {
  return view.scale >= maxScale(viewport, image) * 0.9999;
}

/**
 * Of the pins (in percent), the one drawn nearest `point` (a viewport point),
 * if it is at most `maxDistance` pixels away. A tie goes to the earlier pin.
 */
export function nearestPinWithin<T extends Point>(
  pins: readonly T[],
  point: Point,
  image: Size,
  view: View,
  maxDistance: number,
): T | undefined {
  let nearest: T | undefined;
  let nearestDistance = Infinity;
  for (const pin of pins) {
    const at = percentToViewport(pin, image, view);
    const distance = Math.hypot(at.x - point.x, at.y - point.y);
    if (distance <= maxDistance && distance < nearestDistance) {
      nearest = pin;
      nearestDistance = distance;
    }
  }
  return nearest;
}

/** Moves the view by a drag of (dx, dy) pixels. */
export function panBy(view: View, dx: number, dy: number, viewport: Size, image: Size): View {
  return clampView({ ...view, x: view.x + dx, y: view.y + dy }, viewport, image);
}

/** How much one press of a zoom button or the + / − keys zooms. */
export const ZOOM_STEP_FACTOR = 1.5;

/** How far one press of an arrow key moves the map, in pixels. */
export const PAN_STEP_PX = 80;

/** The middle of the viewport. */
export function viewportCenter(viewport: Size): Point {
  return { x: viewport.width / 2, y: viewport.height / 2 };
}

/** One step in or out, about the middle of the viewport. Stops at the zoom limits. */
export function zoomStep(view: View, direction: 'in' | 'out', viewport: Size, image: Size): View {
  const factor = direction === 'in' ? ZOOM_STEP_FACTOR : 1 / ZOOM_STEP_FACTOR;
  return zoomAt(view, factor, viewportCenter(viewport), viewport, image);
}

export type PanDirection = 'left' | 'right' | 'up' | 'down';

/**
 * One arrow-key step: the view moves that way over the map, so the image
 * moves the other way on screen. Stops at the edges (see clampView).
 */
export function panStep(view: View, direction: PanDirection, viewport: Size, image: Size): View {
  const dx = direction === 'left' ? PAN_STEP_PX : direction === 'right' ? -PAN_STEP_PX : 0;
  const dy = direction === 'up' ? PAN_STEP_PX : direction === 'down' ? -PAN_STEP_PX : 0;
  return panBy(view, dx, dy, viewport, image);
}

// ---------------------------------------------------------------------------
// The scroll wheel
// ---------------------------------------------------------------------------

/** What scrolling does on a map (the Maps setting `scrollMode`). */
export type ScrollMode = 'zoom' | 'pan';

/** The parts of a WheelEvent used here, so this can be tested without the DOM. */
export interface WheelLike {
  deltaX: number;
  deltaY: number;
  /** 0: pixels, 1: lines, 2: pages (WheelEvent.DOM_DELTA_*). */
  deltaMode: number;
  /** Set by a held Ctrl key, and by browsers for a trackpad pinch. */
  ctrlKey: boolean;
}

/** How many pixels one line of wheel scrolling counts as. */
const LINE_PX = 16;

/**
 * A pinch arrives as Ctrl+wheel events with much smaller deltas than a mouse
 * wheel's, so in pan mode (where Ctrl+wheel means a pinch) they count this
 * many times over, for the zoom and for scrolling past its limits alike.
 */
export const PINCH_DELTA_FACTOR = 6;

/** How much the map zooms per pixel of zoom scrolling. */
const ZOOM_PER_PIXEL = 0.0015;

/** A wheel delta in pixels; it comes in pixels, lines, or pages depending on the device. */
export function deltaPixels(delta: number, deltaMode: number, pageSize: number): number {
  if (deltaMode === 1) return delta * LINE_PX;
  if (deltaMode === 2) return delta * pageSize;
  return delta;
}

/**
 * What a wheel event does: zoom by `amount` pixels of scrolling (positive
 * zooms out), or pan by (`dx`, `dy`) pixels, to add to the view.
 */
export type WheelAction = { kind: 'zoom'; amount: number } | { kind: 'pan'; dx: number; dy: number };

/**
 * Zoom mode: every wheel event zooms. Pan mode: Ctrl+wheel (a pinch) zooms,
 * and plain scrolling pans along both axes. Nothing guesses the device.
 */
export function wheelAction(event: WheelLike, mode: ScrollMode, viewport: Size): WheelAction {
  const dy = deltaPixels(event.deltaY, event.deltaMode, viewport.height);
  if (mode === 'zoom') return { kind: 'zoom', amount: dy };
  if (event.ctrlKey) return { kind: 'zoom', amount: dy * PINCH_DELTA_FACTOR };
  const dx = deltaPixels(event.deltaX, event.deltaMode, viewport.width);
  return { kind: 'pan', dx: -dx, dy: -dy };
}

/** The zoom factor for `amount` pixels of zoom scrolling (positive zooms out). */
export function wheelZoomFactor(amount: number): number {
  return Math.exp(-amount * ZOOM_PER_PIXEL);
}
