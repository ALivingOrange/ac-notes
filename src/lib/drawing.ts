// Maps drawn in the app (see components/maps/DrawingEditor.tsx) instead of
// uploaded as an image. A drawing is a few kinds of shapes, each in one of a
// fixed set of styles, so a map can be sketched quickly without picking colors.
//
// A drawing is saved as a small SVG image, so to the rest of the app (the
// viewer, backups, the server) it is a map image like any other. The SVG is
// also the only copy of the drawing: `parseDrawingSvg` reads the shapes back
// from it to edit them again. That only works for SVGs that `drawingToSvg`
// wrote (marked with data-ac-drawing), so the reader only has to understand
// its own output. Styles are CSS classes in one <style> block, and coordinates
// are whole pixels, which keeps the file small: a typical map is a few KB.

import type { Point } from './mapView';

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

export type FillStyle = 'land' | 'grass' | 'forest' | 'water' | 'sand' | 'floor' | 'mountain' | 'building';
export type LineStyle = 'ink' | 'road' | 'trail' | 'river' | 'wall' | 'border';
export type LabelSize = 'small' | 'medium' | 'large';

export interface StyleOption<T extends string> {
  id: T;
  label: string;
  /** The CSS for the style's class. */
  css: string;
}

/**
 * A fill's texture: a tile of marks (SVG elements) drawn over the fill's
 * color and repeated across the shape, so terrain is recognizable at a glance.
 * Tiles are lined up with the drawing, not the shape, so neighbors match.
 */
interface Texture {
  width: number;
  height: number;
  marks: string;
}

/** A grass tuft: three short blades standing on (x, y). */
function tuft(x: number, y: number): string {
  return `M${x - 4} ${y}l-2-7M${x} ${y}v-9M${x + 4} ${y}l2-7`;
}

/** A little ^ tree with a trunk, its top at (x, y), `size` wide on each side. */
function tree(x: number, y: number, size: number): string {
  return `M${x - size} ${y + size + 2}L${x} ${y}L${x + size} ${y + size + 2}M${x} ${y + size + 2}v3`;
}

/**
 * Trees of mixed sizes in uneven clumps, so a forest doesn't read as a row of
 * little mountains.
 */
const FOREST_TREES =
  tree(13, 5, 6) +
  tree(24, 11, 4) +
  tree(6, 17, 4) +
  tree(46, 8, 3) +
  tree(40, 28, 5) +
  tree(50, 37, 4) +
  tree(33, 38, 6);

/** A wave cresting at (x, y). */
function wave(x: number, y: number): string {
  return `M${x} ${y}q5-5 10 0t10 0`;
}

/** A mountain peaking at (x, y), 24 wide and 20 high, shaded on its right. */
function peak(x: number, y: number): string {
  return (
    `<path d="M${x} ${y}L${x + 12} ${y + 20}H${x + 3}Z" fill="#9a8f7c"/>` +
    `<path d="M${x - 12} ${y + 20}L${x} ${y}L${x + 12} ${y + 20}" fill="none" stroke="#5e5446" stroke-width="2.5" stroke-linejoin="round"/>`
  );
}

const TEXTURES: Partial<Record<FillStyle, Texture>> = {
  grass: {
    width: 60,
    height: 60,
    marks: `<path d="${tuft(15, 24)}${tuft(45, 54)}" fill="none" stroke="#86a85a" stroke-width="2.5" stroke-linecap="round"/>`,
  },
  forest: {
    width: 56,
    height: 52,
    marks: `<path d="${FOREST_TREES}" fill="none" stroke="#3f6431" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>`,
  },
  water: {
    width: 72,
    height: 56,
    marks: `<path d="${wave(8, 18)}${wave(44, 46)}" fill="none" stroke="#6ea6c2" stroke-width="2.5" stroke-linecap="round"/>`,
  },
  mountain: { width: 50, height: 44, marks: peak(13, 2) + peak(37, 22) },
};

/** The id of a fill's texture pattern, referenced from its CSS class. */
function textureId(style: FillStyle): string {
  return `drawing-${style}`;
}

/** The fills' colors. A texture's marks are drawn over its fill's color. */
const FILL_COLORS: Record<FillStyle, string> = {
  land: '#ecdfbd',
  grass: '#bcd58f',
  forest: '#8fb373',
  water: '#9fc4d4',
  sand: '#e9d397',
  floor: '#dcd6cb',
  mountain: '#c2b8a3',
  building: '#a3805a',
};

/** A fill style. One with a texture falls back to its plain color if the pattern can't be drawn. */
function fillStyle(id: FillStyle, label: string): StyleOption<FillStyle> {
  const color = FILL_COLORS[id];
  return { id, label, css: TEXTURES[id] ? `fill:url(#${textureId(id)}) ${color}` : `fill:${color}` };
}

/** Fills for rectangles, areas, and the background. Every style id is also a class name, so they must all differ. */
export const FILL_STYLES: StyleOption<FillStyle>[] = [
  fillStyle('land', 'Land'),
  fillStyle('grass', 'Grass'),
  fillStyle('forest', 'Forest'),
  fillStyle('water', 'Water'),
  fillStyle('sand', 'Sand'),
  fillStyle('floor', 'Paved'),
  fillStyle('mountain', 'Mountain'),
  fillStyle('building', 'Building'),
];

export const LINE_STYLES: StyleOption<LineStyle>[] = [
  { id: 'ink', label: 'Ink', css: 'stroke:#4a3b28;stroke-width:3' },
  { id: 'road', label: 'Road', css: 'stroke:#8b6a45;stroke-width:7' },
  { id: 'trail', label: 'Trail', css: 'stroke:#8b6a45;stroke-width:4;stroke-dasharray:10 9' },
  { id: 'river', label: 'River', css: 'stroke:#5d9cc0;stroke-width:11' },
  { id: 'wall', label: 'Wall', css: 'stroke:#2f271e;stroke-width:12;stroke-linecap:square' },
  { id: 'border', label: 'Border', css: 'stroke:#8a3b3b;stroke-width:4;stroke-dasharray:18 8 4 8' },
];

/** Font sizes of labels, in pixels of the drawing. */
const LABEL_FONT_SIZES: Record<LabelSize, number> = { small: 24, medium: 38, large: 60 };

export const LABEL_SIZES: StyleOption<LabelSize>[] = [
  { id: 'small', label: 'Small', css: `font-size:${LABEL_FONT_SIZES.small}px` },
  { id: 'medium', label: 'Medium', css: `font-size:${LABEL_FONT_SIZES.medium}px` },
  { id: 'large', label: 'Large', css: `font-size:${LABEL_FONT_SIZES.large}px;letter-spacing:2px` },
];

const INK = '#4a3b28';
const LABEL_HALO = '#faf5e8';

/**
 * The drawing's stylesheet. `scope` is put in front of every rule, so the
 * editor can draw the shapes inline without the rules reaching the rest of
 * the page; the saved SVG uses none.
 */
export function drawingCss(scope = ''): string {
  const rules: [selectors: string[], body: string][] = [
    [['rect', 'ellipse', 'polygon'], `stroke:${INK};stroke-width:3;stroke-linejoin:round`],
    [['polyline'], 'fill:none;stroke-linejoin:round;stroke-linecap:round'],
    [
      ['text'],
      "font-family:Georgia,'Times New Roman',serif;text-anchor:middle;dominant-baseline:central;fill:#2e2416;" +
        `stroke:${LABEL_HALO};stroke-width:6px;stroke-linejoin:round;paint-order:stroke`,
    ],
    [['.bg', '.grid'], 'stroke:none'],
    [['.grid'], 'fill:url(#drawing-grid)'],
    ...[...FILL_STYLES, ...LINE_STYLES, ...LABEL_SIZES].map((style): [string[], string] => [
      [`.${style.id}`],
      style.css,
    ]),
  ];
  const prefix = scope ? `${scope} ` : '';
  return rules
    .map(([selectors, body]) => `${selectors.map((selector) => prefix + selector).join(',')}{${body}}`)
    .join('');
}

// ---------------------------------------------------------------------------
// Drawings
// ---------------------------------------------------------------------------

/** Coordinates are pixels of the drawing (0..width, 0..height). Lists of points are flat: x1, y1, x2, y2, … */
export type Shape =
  | { kind: 'rect'; style: FillStyle; x: number; y: number; width: number; height: number }
  | { kind: 'ellipse'; style: FillStyle; cx: number; cy: number; rx: number; ry: number }
  | { kind: 'area'; style: FillStyle; points: number[] }
  | { kind: 'line'; style: LineStyle; points: number[] }
  | { kind: 'label'; style: LabelSize; x: number; y: number; text: string };

export type ShapeKind = Shape['kind'];

export interface Drawing {
  width: number;
  height: number;
  background: FillStyle;
  /** Draws a grid of GRID_SIZE squares over the background; rectangles snap to it. */
  grid: boolean;
  /** In drawing order (see `addShape`). */
  shapes: Shape[];
}

export type DrawingSize = 'wide' | 'square' | 'tall';

export const DRAWING_SIZES: Record<DrawingSize, { label: string; width: number; height: number }> = {
  wide: { label: 'Wide', width: 1600, height: 1000 },
  square: { label: 'Square', width: 1200, height: 1200 },
  tall: { label: 'Tall', width: 1000, height: 1600 },
};

export const GRID_SIZE = 50;

export function emptyDrawing(size: DrawingSize = 'wide'): Drawing {
  const { width, height } = DRAWING_SIZES[size];
  return { width, height, background: 'land', grid: false, shapes: [] };
}

/** The size option a drawing has, if it has one of them. */
export function sizeOf(drawing: Drawing): DrawingSize | undefined {
  return (Object.keys(DRAWING_SIZES) as DrawingSize[]).find(
    (size) => DRAWING_SIZES[size].width === drawing.width && DRAWING_SIZES[size].height === drawing.height,
  );
}

/**
 * A new shape starts in a layer, whatever order shapes were made in: areas,
 * then rectangles and ellipses, then lines, then labels. So a road stays
 * visible when a forest is drawn over it, and labels are never hidden. After
 * that the order is the user's (`moveShapeOrder`).
 */
const LAYERS: Record<ShapeKind, number> = { area: 0, rect: 1, ellipse: 1, line: 2, label: 3 };

/** The shapes with `shape` added on top of its layer. */
export function addShape(shapes: Shape[], shape: Shape): Shape[] {
  const layer = LAYERS[shape.kind];
  const index = shapes.findIndex((other) => LAYERS[other.kind] > layer);
  if (index === -1) return [...shapes, shape];
  return [...shapes.slice(0, index), shape, ...shapes.slice(index)];
}

export function replaceShape(shapes: Shape[], index: number, shape: Shape): Shape[] {
  return shapes.map((other, i) => (i === index ? shape : other));
}

/**
 * Moves the shape at `index` one step toward the front (`+1`, drawn later) or
 * the back (`-1`), past its neighbor whatever kind that is. Returns the new
 * list and where the shape is now; both are unchanged at either end.
 */
export function moveShapeOrder(shapes: Shape[], index: number, direction: 1 | -1): { shapes: Shape[]; index: number } {
  const target = index + direction;
  const shape = shapes[index];
  const other = shapes[target];
  if (!shape || !other) return { shapes, index };
  const next = [...shapes];
  next[index] = other;
  next[target] = shape;
  return { shapes: next, index: target };
}

export function removeShape(shapes: Shape[], index: number): Shape[] {
  return shapes.filter((_, i) => i !== index);
}

export function moveShape(shape: Shape, dx: number, dy: number): Shape {
  switch (shape.kind) {
    case 'rect':
    case 'label':
      return { ...shape, x: shape.x + dx, y: shape.y + dy };
    case 'ellipse':
      return { ...shape, cx: shape.cx + dx, cy: shape.cy + dy };
    case 'area':
    case 'line':
      return { ...shape, points: shape.points.map((value, i) => value + (i % 2 === 0 ? dx : dy)) };
  }
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The box around a shape. For labels it is an estimate from the text's length. */
export function shapeBounds(shape: Shape): Bounds {
  switch (shape.kind) {
    case 'rect':
      return { x: shape.x, y: shape.y, width: shape.width, height: shape.height };
    case 'ellipse':
      return { x: shape.cx - shape.rx, y: shape.cy - shape.ry, width: shape.rx * 2, height: shape.ry * 2 };
    case 'label': {
      const fontSize = LABEL_FONT_SIZES[shape.style];
      const width = Math.max(1, shape.text.length) * fontSize * 0.55;
      return { x: shape.x - width / 2, y: shape.y - fontSize * 0.6, width, height: fontSize * 1.2 };
    }
    case 'area':
    case 'line': {
      const xs = shape.points.filter((_, i) => i % 2 === 0);
      const ys = shape.points.filter((_, i) => i % 2 === 1);
      const x = Math.min(...xs);
      const y = Math.min(...ys);
      return { x, y, width: Math.max(...xs) - x, height: Math.max(...ys) - y };
    }
  }
}

/** The nearest grid line to `value`. */
export function snapToGrid(value: number): number {
  return Math.round(value / GRID_SIZE) * GRID_SIZE;
}

/** The rectangle between two corners, dragged in any direction. */
export function rectBetween(a: Point, b: Point): Bounds {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x), height: Math.abs(a.y - b.y) };
}

/**
 * Drops points that barely change the line (Ramer–Douglas–Peucker), so a
 * freehand stroke is stored with a handful of points instead of hundreds.
 * `tolerance` is the furthest, in pixels, the result may stray from the input.
 */
export function simplifyPoints(points: Point[], tolerance: number): Point[] {
  const first = points[0];
  const last = points.at(-1);
  if (points.length <= 2 || !first || !last) return points;
  let furthest = 0;
  let furthestIndex = 0;
  points.forEach((point, i) => {
    const distance = distanceToSegment(point, first, last);
    if (i > 0 && i < points.length - 1 && distance > furthest) {
      furthest = distance;
      furthestIndex = i;
    }
  });
  if (furthest <= tolerance) return [first, last];
  const before = simplifyPoints(points.slice(0, furthestIndex + 1), tolerance);
  const after = simplifyPoints(points.slice(furthestIndex), tolerance);
  return [...before.slice(0, -1), ...after];
}

function distanceToSegment(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t =
    lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared));
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

/** Points as stored in a shape: flat and rounded to whole pixels. */
export function flattenPoints(points: Point[]): number[] {
  return points.flatMap((point) => [Math.round(point.x), Math.round(point.y)]);
}

// ---------------------------------------------------------------------------
// Cutting out a part
// ---------------------------------------------------------------------------

/** A cut-out is scaled up so its longest side is this many pixels (as long as the "Wide" size). */
export const CROP_LONGEST_SIDE = 1600;
/** The smallest box that can be cut out, in pixels of the drawing on each side. */
export const MIN_CROP_SIZE = 40;

/** `box` in whole pixels and kept inside the drawing. */
export function cropBox(drawing: Pick<Drawing, 'width' | 'height'>, box: Bounds): Bounds {
  const clamp = (value: number, max: number) => Math.max(0, Math.min(max, Math.round(value)));
  const left = clamp(box.x, drawing.width);
  const top = clamp(box.y, drawing.height);
  const right = clamp(box.x + box.width, drawing.width);
  const bottom = clamp(box.y + box.height, drawing.height);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/** Whether a box (from `cropBox`) is big enough to cut out. */
export function canCrop(box: Bounds): boolean {
  return box.width >= MIN_CROP_SIZE && box.height >= MIN_CROP_SIZE;
}

/** Whether any part of the segment from (ax, ay) to (bx, by) is inside the box, edges included (Liang–Barsky). */
function segmentTouchesBox(ax: number, ay: number, bx: number, by: number, box: Bounds): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  let enter = 0;
  let leave = 1;
  // Each side of the box limits the part of the segment that is on its inner side.
  const sides: [number, number][] = [
    [-dx, ax - box.x],
    [dx, box.x + box.width - ax],
    [-dy, ay - box.y],
    [dy, box.y + box.height - ay],
  ];
  for (const [direction, room] of sides) {
    if (direction === 0) {
      if (room < 0) return false;
    } else {
      const t = room / direction;
      if (direction < 0) enter = Math.max(enter, t);
      else leave = Math.min(leave, t);
    }
  }
  return enter <= leave;
}

/** Whether a point is inside a polygon of flat points, by the nonzero winding rule (how SVG fills it). */
function polygonContains(points: number[], x: number, y: number): boolean {
  let winding = 0;
  const count = points.length / 2;
  for (let i = 0; i < count; i++) {
    const ax = points[i * 2] ?? 0;
    const ay = points[i * 2 + 1] ?? 0;
    const bx = points[((i + 1) % count) * 2] ?? 0;
    const by = points[((i + 1) % count) * 2 + 1] ?? 0;
    // Which side of the edge the point is on: positive is left.
    const side = (bx - ax) * (y - ay) - (x - ax) * (by - ay);
    if (ay <= y && by > y && side > 0) winding++;
    else if (ay > y && by <= y && side < 0) winding--;
  }
  return winding !== 0;
}

/** Whether any edge of a list of flat points touches the box; `closed` adds the edge from the last point to the first. */
function edgesTouchBox(points: number[], closed: boolean, box: Bounds): boolean {
  const count = points.length / 2;
  if (count === 1) return segmentTouchesBox(points[0] ?? 0, points[1] ?? 0, points[0] ?? 0, points[1] ?? 0, box);
  const edges = closed ? count : count - 1;
  for (let i = 0; i < edges; i++) {
    const next = (i + 1) % count;
    if (
      segmentTouchesBox(
        points[i * 2] ?? 0,
        points[i * 2 + 1] ?? 0,
        points[next * 2] ?? 0,
        points[next * 2 + 1] ?? 0,
        box,
      )
    ) {
      return true;
    }
  }
  return false;
}

/** Whether any of the shape would be drawn inside the box. A label counts only if its middle is inside. */
export function shapeShowsIn(shape: Shape, box: Bounds): boolean {
  const right = box.x + box.width;
  const bottom = box.y + box.height;
  switch (shape.kind) {
    case 'rect':
      return (
        shape.x < right &&
        shape.x + shape.width > box.x &&
        shape.y < bottom &&
        shape.y + shape.height > box.y &&
        shape.width > 0 &&
        shape.height > 0
      );
    case 'ellipse': {
      if (shape.rx === 0 || shape.ry === 0) return false;
      const nearestX = Math.max(box.x, Math.min(right, shape.cx));
      const nearestY = Math.max(box.y, Math.min(bottom, shape.cy));
      return ((nearestX - shape.cx) / shape.rx) ** 2 + ((nearestY - shape.cy) / shape.ry) ** 2 <= 1;
    }
    case 'line':
      return edgesTouchBox(shape.points, false, box);
    case 'area':
      return (
        edgesTouchBox(shape.points, true, box) ||
        polygonContains(shape.points, box.x + box.width / 2, box.y + box.height / 2)
      );
    case 'label':
      return shape.x >= box.x && shape.x <= right && shape.y >= box.y && shape.y <= bottom;
  }
}

/**
 * A new drawing of what is inside `box` (from `cropBox`, and `canCrop`): the box scaled up, keeping its
 * proportions, so its longest side is CROP_LONGEST_SIDE. The background and grid are kept, and so are the
 * shapes that show in the box, in their order. A shape is not clipped: one that reaches outside the box
 * keeps its whole outline, with coordinates below 0 or past the size, and the picture's viewBox hides the
 * rest. Styles are not scaled either: line widths, textures, and label sizes stay as they are, so the
 * cut-out looks like a zoomed-in view of the same map.
 */
export function cropDrawing(drawing: Drawing, box: Bounds): Drawing {
  const scale = CROP_LONGEST_SIDE / Math.max(box.width, box.height);
  const toX = (value: number) => Math.round((value - box.x) * scale);
  const toY = (value: number) => Math.round((value - box.y) * scale);
  const toPoints = (points: number[]) => points.map((value, i) => (i % 2 === 0 ? toX(value) : toY(value)));

  const move = (shape: Shape): Shape => {
    switch (shape.kind) {
      case 'rect': {
        const left = toX(shape.x);
        const top = toY(shape.y);
        return {
          ...shape,
          x: left,
          y: top,
          width: toX(shape.x + shape.width) - left,
          height: toY(shape.y + shape.height) - top,
        };
      }
      case 'ellipse':
        return {
          ...shape,
          cx: toX(shape.cx),
          cy: toY(shape.cy),
          rx: Math.round(shape.rx * scale),
          ry: Math.round(shape.ry * scale),
        };
      case 'area':
      case 'line':
        return { ...shape, points: toPoints(shape.points) };
      case 'label':
        return { ...shape, x: toX(shape.x), y: toY(shape.y) };
    }
  };

  return {
    width: Math.round(box.width * scale),
    height: Math.round(box.height * scale),
    background: drawing.background,
    grid: drawing.grid,
    shapes: drawing.shapes.filter((shape) => shapeShowsIn(shape, box)).map(move),
  };
}

/**
 * Where a point of the drawing lands in the cut-out. Both are percentages (0–100) of their drawing,
 * like a pin. Undefined if the point is outside the box.
 */
export function pointInCrop(drawing: Pick<Drawing, 'width' | 'height'>, box: Bounds, point: Point): Point | undefined {
  const x = (point.x / 100) * drawing.width;
  const y = (point.y / 100) * drawing.height;
  if (x < box.x || x > box.x + box.width || y < box.y || y > box.y + box.height) return undefined;
  return { x: ((x - box.x) / box.width) * 100, y: ((y - box.y) / box.height) * 100 };
}

/** The middle of the box as percentages (0–100) of the drawing, like a pin. */
export function cropCenter(drawing: Pick<Drawing, 'width' | 'height'>, box: Bounds): Point {
  return {
    x: ((box.x + box.width / 2) / drawing.width) * 100,
    y: ((box.y + box.height / 2) / drawing.height) * 100,
  };
}

// ---------------------------------------------------------------------------
// SVG
// ---------------------------------------------------------------------------

/** One shape as an SVG element. The editor renders these too, so it shows exactly what is saved. */
export interface ShapeElement {
  tag: 'rect' | 'ellipse' | 'polygon' | 'polyline' | 'text';
  /** Attributes in the order they are written. `class` is the shape's style. */
  attributes: Record<string, string>;
  /** Text content (labels only). */
  text?: string;
}

export function shapeElement(shape: Shape): ShapeElement {
  switch (shape.kind) {
    case 'rect':
      return {
        tag: 'rect',
        attributes: {
          class: shape.style,
          x: String(shape.x),
          y: String(shape.y),
          width: String(shape.width),
          height: String(shape.height),
        },
      };
    case 'ellipse':
      return {
        tag: 'ellipse',
        attributes: {
          class: shape.style,
          cx: String(shape.cx),
          cy: String(shape.cy),
          rx: String(shape.rx),
          ry: String(shape.ry),
        },
      };
    case 'area':
      return { tag: 'polygon', attributes: { class: shape.style, points: formatPoints(shape.points) } };
    case 'line':
      return { tag: 'polyline', attributes: { class: shape.style, points: formatPoints(shape.points) } };
    case 'label':
      return {
        tag: 'text',
        attributes: { class: shape.style, x: String(shape.x), y: String(shape.y) },
        text: shape.text,
      };
  }
}

/** Marks an SVG as one `drawingToSvg` wrote; the value is the format's version. */
const DRAWING_MARKER = 'data-ac-drawing';
const DRAWING_VERSION = '1';

export const DRAWING_MIME_TYPE = 'image/svg+xml';

/** The grid's pattern, referenced by the .grid class. */
function gridPatternSvg(): string {
  return (
    `<pattern id="drawing-grid" width="${GRID_SIZE}" height="${GRID_SIZE}" patternUnits="userSpaceOnUse">` +
    `<path d="M${GRID_SIZE} 0H0V${GRID_SIZE}" fill="none" stroke="#000" stroke-opacity=".16" stroke-width="2"/>` +
    '</pattern>'
  );
}

/** A fill's texture pattern, referenced by its class; empty for fills without one. */
function texturePatternSvg(style: FillStyle): string {
  const texture = TEXTURES[style];
  if (!texture) return '';
  const { width, height, marks } = texture;
  // The tile's own rect is styled inline: the stylesheet would outline it like a shape.
  return (
    `<pattern id="${textureId(style)}" width="${width}" height="${height}" patternUnits="userSpaceOnUse">` +
    `<rect width="${width}" height="${height}" style="fill:${FILL_COLORS[style]};stroke:none"/>${marks}</pattern>`
  );
}

/** Every pattern the styles can use. The editor defines them all, since any may be picked. */
export function allPatternsSvg(): string {
  return gridPatternSvg() + FILL_STYLES.map((option) => texturePatternSvg(option.id)).join('');
}

/** The fills a drawing uses, in FILL_STYLES order (so the same drawing always gives the same file). */
function usedFillStyles(drawing: Drawing): FillStyle[] {
  const used = new Set<string>([drawing.background]);
  for (const shape of drawing.shapes) {
    if (shape.kind === 'rect' || shape.kind === 'ellipse' || shape.kind === 'area') used.add(shape.style);
  }
  return FILL_STYLES.filter((option) => used.has(option.id)).map((option) => option.id);
}

export function drawingToSvg(drawing: Drawing): string {
  const { width, height } = drawing;
  const lines = [
    `<svg xmlns="http://www.w3.org/2000/svg" ${DRAWING_MARKER}="${DRAWING_VERSION}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<style>${drawingCss()}</style>`,
  ];
  // Only the patterns this drawing uses, to keep the file small.
  const patterns = (drawing.grid ? gridPatternSvg() : '') + usedFillStyles(drawing).map(texturePatternSvg).join('');
  if (patterns) lines.push(`<defs>${patterns}</defs>`);
  lines.push(`<rect class="bg ${drawing.background}" width="${width}" height="${height}"/>`);
  if (drawing.grid) lines.push(`<rect class="grid" width="${width}" height="${height}"/>`);
  for (const shape of drawing.shapes) {
    lines.push(elementToSvg(shapeElement(shape)));
  }
  lines.push('</svg>');
  return lines.join('\n');
}

export function drawingToBlob(drawing: Drawing): Blob {
  return new Blob([drawingToSvg(drawing)], { type: DRAWING_MIME_TYPE });
}

function elementToSvg({ tag, attributes, text }: ShapeElement): string {
  const attributeText = Object.entries(attributes)
    .map(([name, value]) => ` ${name}="${escapeXml(value)}"`)
    .join('');
  return text === undefined ? `<${tag}${attributeText}/>` : `<${tag}${attributeText}>${escapeXml(text)}</${tag}>`;
}

function formatPoints(points: number[]): string {
  const pairs: string[] = [];
  for (let i = 0; i < points.length; i += 2) pairs.push(`${points[i]},${points[i + 1]}`);
  return pairs.join(' ');
}

function escapeXml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function unescapeXml(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
}

/** Whether an image might be a drawing, judged without reading it. */
export function mayBeDrawing(image: Blob): boolean {
  return image.type === DRAWING_MIME_TYPE;
}

const ROOT_PATTERN = /^<svg\b([^>]*)>/;
/** Patterns are left out when reading shapes: their elements are part of a texture, not the drawing. */
const DEFS_PATTERN = /<defs>[\s\S]*?<\/defs>/g;
const ELEMENT_PATTERN = /<(rect|ellipse|polygon|polyline|text)\b([^>]*?)\/?>(?:([^<]*)<\/text>)?/g;
const ATTRIBUTE_PATTERN = /([\w-]+)="([^"]*)"/g;

function readAttributes(text: string): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (const [, name, value] of text.matchAll(ATTRIBUTE_PATTERN)) {
    if (name !== undefined && value !== undefined) attributes[name] = unescapeXml(value);
  }
  return attributes;
}

function isStyle<T extends string>(options: StyleOption<T>[], value: string | undefined): value is T {
  return options.some((option) => option.id === value);
}

function readNumber(value: string | undefined): number | undefined {
  if (value === undefined || value.trim() === '') return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function readPoints(value: string | undefined, minPoints: number): number[] | undefined {
  if (value === undefined) return undefined;
  const numbers = value
    .trim()
    .split(/[\s,]+/)
    .map(readNumber);
  if (numbers.length < minPoints * 2 || numbers.length % 2 !== 0) return undefined;
  if (numbers.some((number) => number === undefined)) return undefined;
  return numbers as number[];
}

/**
 * Reads a drawing back from an SVG that `drawingToSvg` wrote. Returns null
 * for any other SVG (an uploaded one), or one with anything it doesn't
 * recognize, rather than editing a drawing with parts missing.
 */
export function parseDrawingSvg(svg: string): Drawing | null {
  const root = ROOT_PATTERN.exec(svg);
  if (!root) return null;
  const rootAttributes = readAttributes(root[1] ?? '');
  if (rootAttributes[DRAWING_MARKER] !== DRAWING_VERSION) return null;
  const width = readNumber(rootAttributes.width);
  const height = readNumber(rootAttributes.height);
  if (width === undefined || height === undefined || width <= 0 || height <= 0) return null;

  const drawing: Drawing = { width, height, background: 'land', grid: false, shapes: [] };
  for (const [, tag = '', attributeText = '', text] of svg.replace(DEFS_PATTERN, '').matchAll(ELEMENT_PATTERN)) {
    const attributes = readAttributes(attributeText);
    const classes = (attributes.class ?? '').split(' ');
    if (tag === 'rect' && classes[0] === 'bg') {
      if (!isStyle(FILL_STYLES, classes[1])) return null;
      drawing.background = classes[1];
      continue;
    }
    if (tag === 'rect' && classes[0] === 'grid') {
      drawing.grid = true;
      continue;
    }
    const shape = readShape(tag, attributes, text);
    if (!shape) return null;
    drawing.shapes.push(shape);
  }
  return drawing;
}

function readShape(tag: string, attributes: Record<string, string>, text: string | undefined): Shape | undefined {
  const style = attributes.class;
  switch (tag) {
    case 'rect': {
      const x = readNumber(attributes.x);
      const y = readNumber(attributes.y);
      const width = readNumber(attributes.width);
      const height = readNumber(attributes.height);
      if (!isStyle(FILL_STYLES, style) || x === undefined || y === undefined) return undefined;
      if (width === undefined || height === undefined) return undefined;
      return { kind: 'rect', style, x, y, width, height };
    }
    case 'ellipse': {
      const cx = readNumber(attributes.cx);
      const cy = readNumber(attributes.cy);
      const rx = readNumber(attributes.rx);
      const ry = readNumber(attributes.ry);
      if (!isStyle(FILL_STYLES, style) || cx === undefined || cy === undefined) return undefined;
      if (rx === undefined || ry === undefined) return undefined;
      return { kind: 'ellipse', style, cx, cy, rx, ry };
    }
    case 'polygon': {
      const points = readPoints(attributes.points, 3);
      if (!isStyle(FILL_STYLES, style) || !points) return undefined;
      return { kind: 'area', style, points };
    }
    case 'polyline': {
      const points = readPoints(attributes.points, 2);
      if (!isStyle(LINE_STYLES, style) || !points) return undefined;
      return { kind: 'line', style, points };
    }
    case 'text': {
      const x = readNumber(attributes.x);
      const y = readNumber(attributes.y);
      if (!isStyle(LABEL_SIZES, style) || x === undefined || y === undefined || text === undefined) return undefined;
      return { kind: 'label', style, x, y, text: unescapeXml(text) };
    }
  }
  return undefined;
}
