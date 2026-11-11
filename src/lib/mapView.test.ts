import { describe, expect, it } from 'vitest';
import {
  clampView,
  fitView,
  FIT_PADDING_PX,
  isZoomedIn,
  isZoomedOut,
  maxScale,
  minScale,
  nearestPinWithin,
  panBy,
  panStep,
  PAN_STEP_PX,
  PINCH_DELTA_FACTOR,
  wheelAction,
  wheelZoomFactor,
  ZOOM_STEP_FACTOR,
  zoomStep,
  percentToPixel,
  percentToViewport,
  pixelToPercent,
  viewportToPercent,
  zoomAt,
  type Size,
} from './mapView';

const SIZES: Size[] = [
  { width: 100, height: 100 },
  { width: 1920, height: 1080 },
  { width: 640, height: 4000 },
  { width: 37.5, height: 12.25 }, // a tiny, fractional on-screen size
];

describe('percent ↔ pixel conversion', () => {
  it('puts the same percentage at the same relative spot at every image size', () => {
    const pin = { x: 25, y: 80 };
    for (const size of SIZES) {
      const pixel = percentToPixel(pin, size);
      expect(pixel.x / size.width).toBeCloseTo(0.25);
      expect(pixel.y / size.height).toBeCloseTo(0.8);
      const back = pixelToPercent(pixel, size);
      expect(back.x).toBeCloseTo(pin.x);
      expect(back.y).toBeCloseTo(pin.y);
    }
  });

  it('maps corners and the center exactly', () => {
    for (const size of SIZES) {
      expect(percentToPixel({ x: 0, y: 0 }, size)).toEqual({ x: 0, y: 0 });
      expect(percentToPixel({ x: 100, y: 100 }, size)).toEqual({ x: size.width, y: size.height });
      expect(percentToPixel({ x: 50, y: 50 }, size)).toEqual({ x: size.width / 2, y: size.height / 2 });
    }
  });

  it('clamps pixels outside the image to 0–100', () => {
    expect(pixelToPercent({ x: -10, y: 2000 }, { width: 1000, height: 500 })).toEqual({ x: 0, y: 100 });
  });

  it('keeps a pin on the same image spot after zooming and panning', () => {
    const image = { width: 2000, height: 1000 };
    const pin = { x: 30, y: 60 };
    for (const view of [
      { x: 0, y: 0, scale: 1 },
      { x: 48, y: 120, scale: 0.25 },
      { x: -900, y: -350, scale: 3 },
    ]) {
      const onScreen = percentToViewport(pin, image, view);
      const back = viewportToPercent(onScreen, image, view);
      expect(back?.x).toBeCloseTo(pin.x);
      expect(back?.y).toBeCloseTo(pin.y);
    }
  });

  it('reports points outside the drawn image as outside', () => {
    const view = { x: 100, y: 100, scale: 0.5 };
    const image = { width: 400, height: 200 };
    expect(viewportToPercent({ x: 99, y: 150 }, image, view)).toBeUndefined();
    expect(viewportToPercent({ x: 150, y: 201 }, image, view)).toBeUndefined();
    expect(viewportToPercent({ x: 300, y: 200 }, image, view)).toEqual({ x: 100, y: 100 });
  });
});

describe('pan and zoom', () => {
  const viewport = { width: 1000, height: 800 };
  const image = { width: 4000, height: 2000 };

  it('fits the whole image, centered, with padding', () => {
    const view = fitView(viewport, image);
    expect(view.scale).toBeCloseTo((1000 - 2 * FIT_PADDING_PX) / 4000);
    expect(view.x).toBeCloseTo(FIT_PADDING_PX);
    expect(view.y + (image.height * view.scale) / 2).toBeCloseTo(viewport.height / 2);
    expect(isZoomedOut(view, viewport, image)).toBe(true);
  });

  it('zooming keeps the point under the cursor in place', () => {
    const start = fitView(viewport, image);
    const anchor = { x: 300, y: 420 };
    const under = viewportToPercent(anchor, image, start);
    const zoomed = zoomAt(start, 2, anchor, viewport, image);
    expect(zoomed.scale).toBeCloseTo(start.scale * 2);
    const after = percentToViewport(under!, image, zoomed);
    expect(after.x).toBeCloseTo(anchor.x);
    expect(after.y).toBeCloseTo(anchor.y);
    expect(isZoomedOut(zoomed, viewport, image)).toBe(false);
  });

  it("can't zoom out past fitting the viewport", () => {
    const start = fitView(viewport, image);
    const zoomed = zoomAt(start, 0.1, { x: 10, y: 10 }, viewport, image);
    expect(zoomed).toEqual(start);
  });

  it("keeps the image's edges from being dragged past the padding", () => {
    const zoomed = zoomAt(fitView(viewport, image), 4, { x: 500, y: 400 }, viewport, image);
    const draggedFar = panBy(zoomed, 10_000, 10_000, viewport, image);
    expect(draggedFar.x).toBe(FIT_PADDING_PX);
    expect(draggedFar.y).toBe(FIT_PADDING_PX);
    const other = panBy(zoomed, -10_000, -10_000, viewport, image);
    expect(other.x + image.width * other.scale).toBeCloseTo(viewport.width - FIT_PADDING_PX);
  });

  it('centers the image along an axis where it is smaller than the viewport', () => {
    const view = clampView({ x: 0, y: 0, scale: minScale(viewport, image) }, viewport, image);
    expect(view.y + (image.height * view.scale) / 2).toBeCloseTo(viewport.height / 2);
  });
});

describe('zooming in on a pin', () => {
  const viewport = { width: 1000, height: 800 };
  const image = { width: 2000, height: 1000 };
  const view = { x: 0, y: 0, scale: 0.5 }; // the image is drawn 1000 × 500

  it('picks the pin drawn nearest the point, within the range', () => {
    const pins = [
      { id: 'far', x: 90, y: 90 },
      { id: 'near', x: 52, y: 50 }, // drawn at (520, 250)
      { id: 'nearer', x: 49, y: 50 }, // drawn at (490, 250)
    ];
    expect(nearestPinWithin(pins, { x: 500, y: 250 }, image, view, 50)?.id).toBe('nearer');
    expect(nearestPinWithin(pins, { x: 500, y: 400 }, image, view, 50)).toBeUndefined();
  });

  it('gives a tie to the earlier pin, whatever the distance', () => {
    const pins = [
      { id: 'left', x: 49, y: 50 },
      { id: 'right', x: 51, y: 50 },
    ];
    expect(nearestPinWithin(pins, { x: 500, y: 250 }, image, view, 10)?.id).toBe('left');
    expect(nearestPinWithin([...pins].reverse(), { x: 500, y: 250 }, image, view, 10)?.id).toBe('right');
  });

  it('knows when the map is zoomed all the way in', () => {
    const zoomedIn = zoomAt(fitView(viewport, image), 1000, { x: 500, y: 400 }, viewport, image);
    expect(zoomedIn.scale).toBeCloseTo(maxScale(viewport, image));
    expect(isZoomedIn(zoomedIn, viewport, image)).toBe(true);
    expect(isZoomedIn(fitView(viewport, image), viewport, image)).toBe(false);
  });
});

describe('zoom buttons, keys, and the wheel', () => {
  const viewport = { width: 1000, height: 800 };
  const image = { width: 2000, height: 1000 };
  const center = { x: 500, y: 400 };

  it('zooms one step about the middle of the viewport', () => {
    const fitted = fitView(viewport, image);
    const before = viewportToPercent(center, image, fitted);
    const zoomed = zoomStep(fitted, 'in', viewport, image);
    expect(zoomed.scale).toBeCloseTo(fitted.scale * ZOOM_STEP_FACTOR);
    const after = viewportToPercent(center, image, zoomed);
    expect(after?.x).toBeCloseTo(before?.x ?? NaN);
    expect(after?.y).toBeCloseTo(before?.y ?? NaN);
    expect(zoomStep(zoomed, 'out', viewport, image).scale).toBeCloseTo(fitted.scale);
  });

  it('stops at the zoom limits', () => {
    const fitted = fitView(viewport, image);
    expect(zoomStep(fitted, 'out', viewport, image)).toEqual(fitted);
    let view = fitted;
    for (let step = 0; step < 20; step++) view = zoomStep(view, 'in', viewport, image);
    expect(view.scale).toBeCloseTo(maxScale(viewport, image));
    expect(isZoomedIn(view, viewport, image)).toBe(true);
  });

  it('pans one arrow step, moving the image the other way, and stops at the edges', () => {
    const zoomed = zoomAt(fitView(viewport, image), 3, center, viewport, image);
    expect(panStep(zoomed, 'right', viewport, image).x).toBeCloseTo(zoomed.x - PAN_STEP_PX);
    expect(panStep(zoomed, 'left', viewport, image).x).toBeCloseTo(zoomed.x + PAN_STEP_PX);
    expect(panStep(zoomed, 'down', viewport, image).y).toBeCloseTo(zoomed.y - PAN_STEP_PX);
    expect(panStep(zoomed, 'up', viewport, image).y).toBeCloseTo(zoomed.y + PAN_STEP_PX);
    let view = zoomed;
    for (let step = 0; step < 100; step++) view = panStep(view, 'left', viewport, image);
    expect(view.x).toBeCloseTo(FIT_PADDING_PX);
    // Fitted, the image is centered and doesn't move.
    const fitted = fitView(viewport, image);
    expect(panStep(fitted, 'up', viewport, image)).toEqual(fitted);
  });

  it('zooms with every wheel event in zoom mode', () => {
    const wheel = { deltaX: 30, deltaY: 100, deltaMode: 0, ctrlKey: false };
    expect(wheelAction(wheel, 'zoom', viewport)).toEqual({ kind: 'zoom', amount: 100 });
    expect(wheelAction({ ...wheel, ctrlKey: true }, 'zoom', viewport)).toEqual({ kind: 'zoom', amount: 100 });
    expect(wheelAction({ ...wheel, deltaY: 3, deltaMode: 1 }, 'zoom', viewport)).toEqual({ kind: 'zoom', amount: 48 });
    expect(wheelAction({ ...wheel, deltaY: 1, deltaMode: 2 }, 'zoom', viewport)).toEqual({ kind: 'zoom', amount: 800 });
  });

  it('pans along both axes in pan mode, and zooms on a pinch (Ctrl+wheel)', () => {
    const wheel = { deltaX: 30, deltaY: -20, deltaMode: 0, ctrlKey: false };
    expect(wheelAction(wheel, 'pan', viewport)).toEqual({ kind: 'pan', dx: -30, dy: 20 });
    expect(wheelAction({ ...wheel, ctrlKey: true }, 'pan', viewport)).toEqual({
      kind: 'zoom',
      amount: -20 * PINCH_DELTA_FACTOR,
    });
  });

  it('zooms out for positive amounts and in for negative ones', () => {
    expect(wheelZoomFactor(0)).toBe(1);
    expect(wheelZoomFactor(100)).toBeLessThan(1);
    expect(wheelZoomFactor(-100)).toBeCloseTo(1 / wheelZoomFactor(100));
  });
});
