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

export type FillStyle = 'land' | 'grass' | 'forest' | 'water' | 'sand' | 'floor' | 'rock' | 'building';
export type LineStyle = 'ink' | 'road' | 'trail' | 'river' | 'wall' | 'border';
export type LabelSize = 'small' | 'medium' | 'large';

export interface StyleOption<T extends string> {
  id: T;
  label: string;
  /** The CSS for the style's class. */
  css: string;
}

/** Fills for rectangles, areas, and the background. Every style id is also a class name, so they must all differ. */
export const FILL_STYLES: StyleOption<FillStyle>[] = [
  { id: 'land', label: 'Land', css: 'fill:#ecdfbd' },
  { id: 'grass', label: 'Grass', css: 'fill:#bcd58f' },
  { id: 'forest', label: 'Forest', css: 'fill:#77a061' },
  { id: 'water', label: 'Water', css: 'fill:#9fc4d4' },
  { id: 'sand', label: 'Sand', css: 'fill:#e9d397' },
  { id: 'floor', label: 'Floor', css: 'fill:#dcd6cb' },
  { id: 'rock', label: 'Rock', css: 'fill:#9d9486' },
  { id: 'building', label: 'Building', css: 'fill:#a3805a' },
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
    [['rect', 'polygon'], `stroke:${INK};stroke-width:3;stroke-linejoin:round`],
    [['polyline'], 'fill:none;stroke-linejoin:round;stroke-linecap:round'],
    [
      ['text'],
      "font-family:Georgia,'Times New Roman',serif;text-anchor:middle;dominant-baseline:central;fill:#2e2416;" +
        `stroke:${LABEL_HALO};stroke-width:6px;stroke-linejoin:round;paint-order:stroke`,
    ],
    [['.bg', '.grid'], 'stroke:none'],
    [['.grid'], 'fill:url(#drawing-grid)'],
    ...[...FILL_STYLES, ...LINE_STYLES, ...LABEL_SIZES].map((style): [string[], string] => [[`.${style.id}`], style.css]),
  ];
  const prefix = scope ? `${scope} ` : '';
  return rules.map(([selectors, body]) => `${selectors.map((selector) => prefix + selector).join(',')}{${body}}`).join('');
}

// ---------------------------------------------------------------------------
// Drawings
// ---------------------------------------------------------------------------

/** Coordinates are pixels of the drawing (0..width, 0..height). Lists of points are flat: x1, y1, x2, y2, … */
export type Shape =
  | { kind: 'rect'; style: FillStyle; x: number; y: number; width: number; height: number }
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
 * Shapes are drawn in layers, whatever order they were made in: areas, then
 * rectangles, then lines, then labels. So a road stays visible when a forest
 * is drawn over it, and labels are never hidden.
 */
const LAYERS: Record<ShapeKind, number> = { area: 0, rect: 1, line: 2, label: 3 };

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

export function removeShape(shapes: Shape[], index: number): Shape[] {
  return shapes.filter((_, i) => i !== index);
}

export function moveShape(shape: Shape, dx: number, dy: number): Shape {
  switch (shape.kind) {
    case 'rect':
    case 'label':
      return { ...shape, x: shape.x + dx, y: shape.y + dy };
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
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared));
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

/** Points as stored in a shape: flat and rounded to whole pixels. */
export function flattenPoints(points: Point[]): number[] {
  return points.flatMap((point) => [Math.round(point.x), Math.round(point.y)]);
}

// ---------------------------------------------------------------------------
// SVG
// ---------------------------------------------------------------------------

/** One shape as an SVG element. The editor renders these too, so it shows exactly what is saved. */
export interface ShapeElement {
  tag: 'rect' | 'polygon' | 'polyline' | 'text';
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
    case 'area':
      return { tag: 'polygon', attributes: { class: shape.style, points: formatPoints(shape.points) } };
    case 'line':
      return { tag: 'polyline', attributes: { class: shape.style, points: formatPoints(shape.points) } };
    case 'label':
      return { tag: 'text', attributes: { class: shape.style, x: String(shape.x), y: String(shape.y) }, text: shape.text };
  }
}

/** Marks an SVG as one `drawingToSvg` wrote; the value is the format's version. */
const DRAWING_MARKER = 'data-ac-drawing';
const DRAWING_VERSION = '1';

export const DRAWING_MIME_TYPE = 'image/svg+xml';

/** The grid's pattern, referenced by the .grid class. The editor draws it too. */
export function gridPatternSvg(): string {
  return (
    `<pattern id="drawing-grid" width="${GRID_SIZE}" height="${GRID_SIZE}" patternUnits="userSpaceOnUse">` +
    `<path d="M${GRID_SIZE} 0H0V${GRID_SIZE}" fill="none" stroke="#000" stroke-opacity=".16" stroke-width="2"/>` +
    '</pattern>'
  );
}

export function drawingToSvg(drawing: Drawing): string {
  const { width, height } = drawing;
  const lines = [
    `<svg xmlns="http://www.w3.org/2000/svg" ${DRAWING_MARKER}="${DRAWING_VERSION}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
    `<style>${drawingCss()}</style>`,
    `<rect class="bg ${drawing.background}" width="${width}" height="${height}"/>`,
  ];
  if (drawing.grid) {
    lines.push(`<defs>${gridPatternSvg()}</defs>`, `<rect class="grid" width="${width}" height="${height}"/>`);
  }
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
const ELEMENT_PATTERN = /<(rect|polygon|polyline|text)\b([^>]*?)\/?>(?:([^<]*)<\/text>)?/g;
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
  const numbers = value.trim().split(/[\s,]+/).map(readNumber);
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
  for (const [, tag = '', attributeText = '', text] of svg.matchAll(ELEMENT_PATTERN)) {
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
