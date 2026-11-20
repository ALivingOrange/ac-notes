import {
  createElement,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
} from 'react';
import {
  addShape,
  DRAWING_SIZES,
  drawingCss,
  FILL_STYLES,
  flattenPoints,
  allPatternsSvg,
  LABEL_SIZES,
  LINE_STYLES,
  moveShape,
  moveShapeOrder,
  rectBetween,
  removeShape,
  replaceShape,
  shapeBounds,
  shapeElement,
  simplifyPoints,
  sizeOf,
  snapToGrid,
  type Drawing,
  type DrawingSize,
  type FillStyle,
  type LabelSize,
  type LineStyle,
  type Shape,
  type ShapeKind,
} from '../../lib/drawing';
import { isTyping } from '../../lib/isTyping';
import type { Point } from '../../lib/mapView';

/** A pin already on the map, in percentages like the pin itself. */
export interface PinMarker {
  id: string;
  x: number;
  y: number;
  label: string;
}

interface DrawingEditorProps {
  initial: Drawing;
  /** Called with the drawing after every change (including undo). */
  onChange: (drawing: Drawing) => void;
  /** Pins already on the map, shown faintly so the drawing lines up with them. */
  pins?: PinMarker[];
  /** Whether the size can be changed. Only before the map exists, since pins are placed relative to it. */
  canResize?: boolean;
}

type Tool = 'select' | ShapeKind;

const TOOLS: { id: Tool; label: string; code: string; key: string; hint: string }[] = [
  {
    id: 'select',
    label: 'Select',
    code: 'KeyV',
    key: 'V',
    hint: 'Click a shape to select it and drag to move it, delete removes it. Ctrl+↑ / Ctrl+↓ moves it forward or back. Double-click a label to change it.',
  },
  { id: 'rect', label: 'Rectangle', code: 'KeyR', key: 'R', hint: 'Drag to draw. Should be simple' },
  {
    id: 'ellipse',
    label: 'Ellipse',
    code: 'KeyE',
    key: 'E',
    hint: 'Drag from corner to corner to draw an ellipse. Hold Shift for a circle.',
  },
  {
    id: 'area',
    label: 'Area',
    code: 'KeyA',
    key: 'A',
    hint: 'Drag to encircle an area to fill in. It’s lovely when you get used to it, I promise.',
  },
  {
    id: 'line',
    label: 'Line',
    code: 'KeyL',
    key: 'L',
    hint: 'Drag to draw a road, river, or wall. Hold Shift for a straight line.',
  },
  {
    id: 'label',
    label: 'Label',
    code: 'KeyT',
    key: 'T',
    hint: 'Click a spot, type the words, hit enter, and bask in the glory of your fire writing.',
  },
];

/** The style each kind of shape is drawn in next. */
interface CurrentStyles {
  rect: FillStyle;
  ellipse: FillStyle;
  area: FillStyle;
  line: LineStyle;
  label: LabelSize;
}

const STYLE_OPTIONS = {
  rect: FILL_STYLES,
  ellipse: FILL_STYLES,
  area: FILL_STYLES,
  line: LINE_STYLES,
  label: LABEL_SIZES,
};

/** Freehand strokes record a point once the pointer has moved this far (in pixels of the drawing). */
const MIN_POINT_SPACING = 3;
/** How far a simplified freehand stroke may stray from what was drawn (in pixels of the drawing). */
const SIMPLIFY_TOLERANCE = 1.5;
/** Shapes smaller than this (in pixels of the drawing) are taken to be a stray click and dropped. */
const MIN_SHAPE_SIZE = 4;
const MAX_UNDO = 100;
/** Zooming in the editor: the canvas is this many times its fitted size, at most. */
const MIN_ZOOM = 1;
const MAX_ZOOM = 8;
const ZOOM_STEP = 1.25;
/** How much one notch of the mouse wheel (with Ctrl) zooms by. */
const WHEEL_ZOOM_STEP = 1.1;

/** The editor's stylesheet is scoped to this class, so it only styles the drawing. */
const ART_CLASS = 'drawing-art';
const ART_CSS = drawingCss(`.${ART_CLASS}`);

type Gesture =
  | { type: 'rect' | 'ellipse'; start: Point; current: Point; square: boolean }
  | { type: 'freehand'; kind: 'area' | 'line'; points: Point[]; straight: boolean }
  | { type: 'move'; index: number; start: Point; dx: number; dy: number };

/** A label being typed: a new one at x, y, or the existing one at `index`. */
interface LabelEdit {
  index?: number;
  x: number;
  y: number;
  text: string;
}

interface History {
  past: Drawing[];
  present: Drawing;
  future: Drawing[];
}

/**
 * Draws a map from rectangles, freehand areas and lines, and labels, each in
 * one of a few fixed styles (see src/lib/drawing.ts). Every change can be
 * undone. The drawing is kept here; the parent hears about it through `onChange`.
 */
export function DrawingEditor({ initial, onChange, pins, canResize = false }: DrawingEditorProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [history, setHistory] = useState<History>({ past: [], present: initial, future: [] });
  const [tool, setTool] = useState<Tool>('rect');
  const [styles, setStyles] = useState<CurrentStyles>({
    rect: 'building',
    ellipse: 'water',
    area: 'forest',
    line: 'road',
    label: 'medium',
  });
  const [selected, setSelected] = useState<number>();
  const [zoom, setZoom] = useState(1);
  const stageRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const zoomRef = useRef(1);
  /** Where on the canvas (fractions) a zoom should keep under the pointer (stage-relative pixels). */
  const zoomAnchor = useRef<{ fx: number; fy: number; offsetX: number; offsetY: number }>(undefined);
  const [gesture, setGesture] = useState<Gesture>();
  const [labelEdit, setLabelEditState] = useState<LabelEdit>();
  // Finishing a label can be asked for twice in a row (a click elsewhere, then the
  // input losing focus); the ref makes sure it only counts once.
  const labelEditRef = useRef<LabelEdit>(undefined);
  /** Set when pressing the pointer finished a label, so the click that follows does nothing else. */
  const clickFinishedLabel = useRef(false);

  const drawing = history.present;
  const selectedShape = selected === undefined ? undefined : drawing.shapes[selected];
  /** Which kind of shape the style buttons are for. */
  const styleKind: ShapeKind | undefined = tool === 'select' ? selectedShape?.kind : tool;

  function setLabelEdit(edit: LabelEdit | undefined) {
    labelEditRef.current = edit;
    setLabelEditState(edit);
  }

  // Only one change per event handler: each one builds on `history` as of the last render.
  function commit(next: Drawing) {
    setHistory({ past: [...history.past, history.present].slice(-MAX_UNDO), present: next, future: [] });
    onChange(next);
  }

  function undo() {
    const previous = history.past.at(-1);
    if (!previous) return;
    setHistory({ past: history.past.slice(0, -1), present: previous, future: [history.present, ...history.future] });
    setSelected(undefined);
    onChange(previous);
  }

  function redo() {
    const [next, ...future] = history.future;
    if (!next) return;
    setHistory({ past: [...history.past, history.present], present: next, future });
    setSelected(undefined);
    onChange(next);
  }

  /** Zooms to `next` (kept within limits), keeping the point at clientX/Y where it is; the middle if none. */
  function zoomTo(next: number, clientX?: number, clientY?: number) {
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, next));
    if (!stage || !canvas || clamped === zoomRef.current) return;
    const stageBox = stage.getBoundingClientRect();
    const box = canvas.getBoundingClientRect();
    const x = clientX ?? stageBox.left + stageBox.width / 2;
    const y = clientY ?? stageBox.top + stageBox.height / 2;
    zoomAnchor.current = {
      fx: Math.min(1, Math.max(0, (x - box.left) / box.width)),
      fy: Math.min(1, Math.max(0, (y - box.top) / box.height)),
      offsetX: x - stageBox.left,
      offsetY: y - stageBox.top,
    };
    zoomRef.current = clamped;
    setZoom(clamped);
  }

  // After the canvas has its new size, scroll so the anchored point is still under the pointer.
  useLayoutEffect(() => {
    const anchor = zoomAnchor.current;
    const stage = stageRef.current;
    const canvas = canvasRef.current;
    zoomAnchor.current = undefined;
    if (!anchor || !stage || !canvas) return;
    const stageBox = stage.getBoundingClientRect();
    const box = canvas.getBoundingClientRect();
    stage.scrollLeft += box.left + anchor.fx * box.width - (stageBox.left + anchor.offsetX);
    stage.scrollTop += box.top + anchor.fy * box.height - (stageBox.top + anchor.offsetY);
  }, [zoom]);

  // Ctrl + wheel (also a trackpad pinch) zooms. A native listener, since React's wheel events can't be cancelled.
  const zoomToRef = useRef(zoomTo);
  useEffect(() => {
    zoomToRef.current = zoomTo;
  });
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    function onWheel(event: WheelEvent) {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const factor = event.deltaY < 0 ? WHEEL_ZOOM_STEP : 1 / WHEEL_ZOOM_STEP;
      zoomToRef.current(zoomRef.current * factor, event.clientX, event.clientY);
    }
    stage.addEventListener('wheel', onWheel, { passive: false });
    return () => stage.removeEventListener('wheel', onWheel);
  }, []);

  /** Moves the selected shape one step forward or back in the drawing order. */
  function reorderSelected(direction: 1 | -1) {
    if (selected === undefined) return;
    const result = moveShapeOrder(drawing.shapes, selected, direction);
    if (result.shapes === drawing.shapes) return;
    setSelected(result.index);
    changeShapes(result.shapes);
  }

  function changeShapes(shapes: Shape[]) {
    commit({ ...drawing, shapes });
  }

  function deleteSelected() {
    if (selected === undefined) return;
    setSelected(undefined);
    changeShapes(removeShape(drawing.shapes, selected));
  }

  function chooseTool(next: Tool) {
    finishLabel();
    setTool(next);
    setSelected(undefined);
  }

  function chooseStyle(kind: ShapeKind, style: string) {
    setStyles({ ...styles, [kind]: style });
    if (tool === 'select' && selected !== undefined && selectedShape?.kind === kind) {
      changeShapes(replaceShape(drawing.shapes, selected, { ...selectedShape, style } as Shape));
    }
  }

  /** The pointer's position in pixels of the drawing, kept inside it. */
  function drawingPoint(event: MouseEvent): Point {
    const box = svgRef.current!.getBoundingClientRect();
    const clamp = (value: number, max: number) => Math.min(max, Math.max(0, value));
    return {
      x: clamp(((event.clientX - box.left) / box.width) * drawing.width, drawing.width),
      y: clamp(((event.clientY - box.top) / box.height) * drawing.height, drawing.height),
    };
  }

  function snapped(point: Point): Point {
    return drawing.grid ? { x: snapToGrid(point.x), y: snapToGrid(point.y) } : point;
  }

  /** The shape under the pointer, if any (shapes carry their index as data-shape). */
  function shapeIndexAt(event: MouseEvent): number | undefined {
    const element = event.target instanceof Element ? event.target.closest('[data-shape]') : null;
    return element ? Number(element.getAttribute('data-shape')) : undefined;
  }

  function startLabelEdit(point: Point, index?: number) {
    const shape = index === undefined ? undefined : drawing.shapes[index];
    if (shape?.kind === 'label') setLabelEdit({ index, x: shape.x, y: shape.y, text: shape.text });
    else setLabelEdit({ x: Math.round(point.x), y: Math.round(point.y), text: '' });
  }

  function finishLabel() {
    const edit = labelEditRef.current;
    if (!edit) return;
    setLabelEdit(undefined);
    const text = edit.text.trim();
    const existing = edit.index === undefined ? undefined : drawing.shapes[edit.index];
    if (edit.index !== undefined && existing?.kind === 'label') {
      if (text === existing.text) return;
      changeShapes(
        text === ''
          ? removeShape(drawing.shapes, edit.index)
          : replaceShape(drawing.shapes, edit.index, { ...existing, text }),
      );
    } else if (text !== '') {
      changeShapes(addShape(drawing.shapes, { kind: 'label', style: styles.label, x: edit.x, y: edit.y, text }));
    }
  }

  function handlePointerDown(event: PointerEvent<SVGSVGElement>) {
    if (event.button !== 0) return;
    clickFinishedLabel.current = false;
    // A click away from a label being typed only finishes it: that is a change,
    // and a handler makes at most one.
    if (labelEditRef.current) {
      finishLabel();
      clickFinishedLabel.current = true;
      return;
    }
    rootRef.current?.focus({ preventScroll: true }); // so the editor's keys work
    const point = drawingPoint(event);
    const hit = shapeIndexAt(event);

    if (tool === 'label') return; // see handleClick

    event.currentTarget.setPointerCapture(event.pointerId);
    if (tool === 'select') {
      setSelected(hit);
      if (hit !== undefined) setGesture({ type: 'move', index: hit, start: point, dx: 0, dy: 0 });
    } else if (tool === 'rect' || tool === 'ellipse') {
      const start = snapped(point);
      setGesture({ type: tool, start, current: start, square: event.shiftKey });
    } else {
      setGesture({ type: 'freehand', kind: tool, points: [point], straight: event.shiftKey });
    }
  }

  function handlePointerMove(event: PointerEvent<SVGSVGElement>) {
    if (!gesture) return;
    const point = drawingPoint(event);
    if (gesture.type === 'rect' || gesture.type === 'ellipse') {
      setGesture({ ...gesture, current: snapped(point), square: event.shiftKey });
    } else if (gesture.type === 'move') {
      const dx = point.x - gesture.start.x;
      const dy = point.y - gesture.start.y;
      setGesture({ ...gesture, dx: drawing.grid ? snapToGrid(dx) : dx, dy: drawing.grid ? snapToGrid(dy) : dy });
    } else if (gesture.type === 'freehand') {
      const last = gesture.points.at(-1);
      const straight = gesture.kind === 'line' && event.shiftKey;
      const tooClose = last && Math.hypot(point.x - last.x, point.y - last.y) < MIN_POINT_SPACING;
      if (tooClose && straight === gesture.straight) return;
      setGesture({ ...gesture, points: [...gesture.points, point], straight });
    }
  }

  function handlePointerUp() {
    if (!gesture) return;
    setGesture(undefined);
    if (gesture.type === 'move') {
      const moved = drawing.shapes[gesture.index];
      if (moved && (gesture.dx !== 0 || gesture.dy !== 0)) {
        const shape = moveShape(moved, Math.round(gesture.dx), Math.round(gesture.dy));
        changeShapes(replaceShape(drawing.shapes, gesture.index, shape));
      }
      return;
    }
    const shape = shapeFromGesture(gesture, styles, true);
    if (shape && !isStrayClick(shape)) changeShapes(addShape(drawing.shapes, shape));
  }

  /**
   * The label tool starts typing on click rather than pointer down: pressing
   * the button moves the focus, which would take it from the new input.
   */
  function handleClick(event: MouseEvent<SVGSVGElement>) {
    if (clickFinishedLabel.current) {
      clickFinishedLabel.current = false;
      return;
    }
    if (tool !== 'label') return;
    const hit = shapeIndexAt(event);
    startLabelEdit(drawingPoint(event), hit !== undefined && drawing.shapes[hit]?.kind === 'label' ? hit : undefined);
  }

  function handleDoubleClick(event: MouseEvent<SVGSVGElement>) {
    if (tool !== 'select') return;
    const hit = shapeIndexAt(event);
    if (hit !== undefined && drawing.shapes[hit]?.kind === 'label') startLabelEdit(drawingPoint(event), hit);
  }

  function handleKeyDown(event: KeyboardEvent) {
    if (isTyping(event.target)) return;
    const ctrl = event.ctrlKey || event.metaKey;
    if (ctrl && event.code === 'KeyZ') {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
      return;
    }
    if (ctrl && event.code === 'KeyY') {
      event.preventDefault();
      redo();
      return;
    }
    if (ctrl && (event.code === 'ArrowUp' || event.code === 'ArrowDown') && !event.altKey) {
      event.preventDefault();
      reorderSelected(event.code === 'ArrowUp' ? 1 : -1);
      return;
    }
    if (ctrl || event.altKey) return;

    if ((event.key === 'Delete' || event.key === 'Backspace') && selected !== undefined) {
      event.preventDefault();
      deleteSelected();
    } else if (event.key === '+' || event.key === '=') {
      event.preventDefault();
      zoomTo(zoomRef.current * ZOOM_STEP);
    } else if (event.key === '-') {
      event.preventDefault();
      zoomTo(zoomRef.current / ZOOM_STEP);
    } else if (event.code === 'Digit0') {
      event.preventDefault();
      zoomTo(1);
    } else if (event.key === 'Escape' && selected !== undefined) {
      event.preventDefault(); // keeps the dialog open
      setSelected(undefined);
    } else if (/^Digit[1-9]$/.test(event.code) && styleKind) {
      const option = STYLE_OPTIONS[styleKind][Number(event.code.slice(5)) - 1];
      if (option) chooseStyle(styleKind, option.id);
    } else {
      const next = TOOLS.find((candidate) => candidate.code === event.code);
      if (next) chooseTool(next.id);
    }
  }

  // What to draw: the committed shapes, with the gesture in progress applied.
  let shapes = drawing.shapes;
  const moving = gesture?.type === 'move' ? shapes[gesture.index] : undefined;
  if (gesture?.type === 'move' && moving) {
    shapes = replaceShape(shapes, gesture.index, moveShape(moving, gesture.dx, gesture.dy));
  }
  const draft = gesture ? shapeFromGesture(gesture, styles, false) : undefined;
  const selectionShape = selected === undefined ? undefined : shapes[selected];
  const size = sizeOf(drawing);
  const hint = TOOLS.find((candidate) => candidate.id === tool)?.hint;

  return (
    <div ref={rootRef} className="drawing-editor" tabIndex={-1} onKeyDown={handleKeyDown}>
      <style>{ART_CSS}</style>
      <div className="drawing-toolbar">
        <div className="drawing-tools" role="group" aria-label="Tools" data-tour="drafting">
          {TOOLS.map((candidate) => (
            <button
              key={candidate.id}
              type="button"
              className={candidate.id === tool ? 'drawing-tool drawing-tool-active' : 'drawing-tool'}
              aria-pressed={candidate.id === tool}
              title={`${candidate.label} (${candidate.key})`}
              onClick={() => chooseTool(candidate.id)}
            >
              {candidate.label} <kbd>{candidate.key}</kbd>
            </button>
          ))}
        </div>

        <div className="drawing-styles" role="group" aria-label="Style">
          {styleKind ? (
            STYLE_OPTIONS[styleKind].map((option, index) => {
              const active =
                (selectedShape?.kind === styleKind ? selectedShape.style : styles[styleKind]) === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  className={active ? 'drawing-style drawing-style-active' : 'drawing-style'}
                  aria-pressed={active}
                  title={`${option.label} (${index + 1})`}
                  onClick={() => chooseStyle(styleKind, option.id)}
                >
                  <StyleSwatch kind={styleKind} style={option.id} />
                  <span>{option.label}</span>
                </button>
              );
            })
          ) : (
            <span className="muted drawing-styles-empty">Select a shape to change its style.</span>
          )}
        </div>

        <div className="drawing-settings">
          <label>
            Background{' '}
            <select
              value={drawing.background}
              onChange={(event) => commit({ ...drawing, background: event.target.value as FillStyle })}
            >
              {FILL_STYLES.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          {canResize && (
            <label>
              Shape{' '}
              <select
                value={size ?? ''}
                onChange={(event) => commit({ ...drawing, ...pickSize(event.target.value as DrawingSize) })}
              >
                {(Object.keys(DRAWING_SIZES) as DrawingSize[]).map((option) => (
                  <option key={option} value={option}>
                    {DRAWING_SIZES[option].label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            <input
              type="checkbox"
              checked={drawing.grid}
              onChange={() => commit({ ...drawing, grid: !drawing.grid })}
            />{' '}
            Grid
          </label>
          <button
            type="button"
            className="small-button"
            disabled={history.past.length === 0}
            onClick={undo}
            title="Ctrl+Z"
          >
            Undo
          </button>
          <button
            type="button"
            className="small-button"
            disabled={history.future.length === 0}
            onClick={redo}
            title="Ctrl+Shift+Z"
          >
            Redo
          </button>
          <button type="button" className="small-button" disabled={selected === undefined} onClick={deleteSelected}>
            Delete
          </button>
          <button
            type="button"
            className="small-button"
            disabled={selected === undefined}
            onClick={() => reorderSelected(1)}
            title="Ctrl+↑"
          >
            Forward
          </button>
          <button
            type="button"
            className="small-button"
            disabled={selected === undefined}
            onClick={() => reorderSelected(-1)}
            title="Ctrl+↓"
          >
            Back
          </button>
          <span className="drawing-zoom" role="group" aria-label="Zoom">
            <button
              type="button"
              className="small-button"
              disabled={zoom <= MIN_ZOOM}
              onClick={() => zoomTo(zoom / ZOOM_STEP)}
              title="Zoom out (−)"
              aria-label="Zoom out"
            >
              −
            </button>
            <button
              type="button"
              className="small-button"
              disabled={zoom === 1}
              onClick={() => zoomTo(1)}
              title="Fit to window (0)"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              className="small-button"
              disabled={zoom >= MAX_ZOOM}
              onClick={() => zoomTo(zoom * ZOOM_STEP)}
              title="Zoom in (+ or Ctrl+wheel)"
              aria-label="Zoom in"
            >
              +
            </button>
          </span>
        </div>
      </div>

      <div ref={stageRef} className="drawing-stage">
        <div
          ref={canvasRef}
          className="drawing-canvas"
          style={{
            aspectRatio: `${drawing.width} / ${drawing.height}`,
            width: `calc(min(100cqw, calc(100cqh * ${drawing.width / drawing.height})) * ${zoom})`,
          }}
        >
          <svg
            ref={svgRef}
            className={`${ART_CLASS} drawing-tool-${tool}`}
            viewBox={`0 0 ${drawing.width} ${drawing.height}`}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={() => setGesture(undefined)}
            onClick={handleClick}
            onDoubleClick={handleDoubleClick}
          >
            <defs dangerouslySetInnerHTML={{ __html: allPatternsSvg() }} />
            <rect className={`bg ${drawing.background}`} width={drawing.width} height={drawing.height} />
            {drawing.grid && <rect className="grid" width={drawing.width} height={drawing.height} />}
            {shapes.map((shape, index) =>
              index === labelEdit?.index ? null : (
                <ShapeView key={index} shape={shape} index={index} hitArea={tool === 'select' || tool === 'label'} />
              ),
            )}
            {draft && <ShapeView shape={draft} />}
          </svg>

          <svg
            className="drawing-overlay"
            viewBox={`0 0 ${drawing.width} ${drawing.height}`}
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            {selectionShape && <SelectionBox shape={selectionShape} />}
          </svg>

          {pins?.map((pin) => (
            <span key={pin.id} className="drawing-pin" style={{ left: `${pin.x}%`, top: `${pin.y}%` }}>
              {pin.label}
            </span>
          ))}

          {labelEdit && (
            <input
              key={labelEdit.index ?? `${labelEdit.x},${labelEdit.y}`}
              className="drawing-label-input"
              style={{
                left: `${(labelEdit.x / drawing.width) * 100}%`,
                top: `${(labelEdit.y / drawing.height) * 100}%`,
              }}
              aria-label="Label text"
              placeholder="Label"
              autoFocus
              value={labelEdit.text}
              onChange={(event) => setLabelEdit({ ...labelEdit, text: event.target.value })}
              onBlur={finishLabel}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  finishLabel();
                } else if (event.key === 'Escape') {
                  event.preventDefault(); // keeps the dialog open
                  setLabelEdit(undefined);
                } else {
                  return;
                }
                rootRef.current?.focus({ preventScroll: true }); // so the editor's keys work again
              }}
            />
          )}
        </div>
      </div>
      {hint && <p className="field-hint drawing-hint">{hint}</p>}
    </div>
  );
}

function pickSize(size: DrawingSize): { width: number; height: number } {
  const { width, height } = DRAWING_SIZES[size];
  return { width, height };
}

/**
 * The shape a gesture makes. `final` simplifies freehand strokes and rounds
 * to whole pixels; drafts shown while dragging skip that.
 */
function shapeFromGesture(gesture: Gesture, styles: CurrentStyles, final: boolean): Shape | undefined {
  const round = (value: number) => (final ? Math.round(value) : value);
  if (gesture.type === 'ellipse') {
    const box = rectBetween(gesture.start, squareCorner(gesture));
    return {
      kind: 'ellipse',
      style: styles.ellipse,
      cx: round(box.x + box.width / 2),
      cy: round(box.y + box.height / 2),
      rx: round(box.width / 2),
      ry: round(box.height / 2),
    };
  }
  if (gesture.type === 'rect') {
    const box = rectBetween(gesture.start, gesture.current);
    return {
      kind: 'rect',
      style: styles.rect,
      x: round(box.x),
      y: round(box.y),
      width: round(box.width),
      height: round(box.height),
    };
  }
  if (gesture.type === 'freehand') {
    const { points } = gesture;
    const first = points[0];
    const last = points.at(-1);
    const kept = gesture.straight && first && last ? [first, last] : points;
    const simplified = final ? simplifyPoints(kept, SIMPLIFY_TOLERANCE) : kept;
    const flat = final ? flattenPoints(simplified) : simplified.flatMap((point) => [point.x, point.y]);
    if (gesture.kind === 'area') return { kind: 'area', style: styles.area, points: flat };
    return { kind: 'line', style: styles.line, points: flat };
  }
  return undefined;
}

/** The corner a box is dragged to; with Shift held, the one that makes the box square. */
function squareCorner(gesture: { start: Point; current: Point; square: boolean }): Point {
  if (!gesture.square) return gesture.current;
  const dx = gesture.current.x - gesture.start.x;
  const dy = gesture.current.y - gesture.start.y;
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  return { x: gesture.start.x + Math.sign(dx) * side, y: gesture.start.y + Math.sign(dy) * side };
}

/** Whether a new shape is too small to have been meant: a click with a drawing tool. */
function isStrayClick(shape: Shape): boolean {
  if (shape.kind === 'area' && shape.points.length < 6) return true;
  if (shape.kind === 'line' && shape.points.length < 4) return true;
  const { width, height } = shapeBounds(shape);
  // A straight line may be flat; anything else needs some width and height.
  const smallest = shape.kind === 'line' ? Math.max(width, height) : Math.min(width, height);
  return smallest < MIN_SHAPE_SIZE;
}

/** A drawing as it is saved, drawn inline and not editable. */
export function DrawingArt({ drawing }: { drawing: Drawing }) {
  return (
    <>
      <style>{ART_CSS}</style>
      <svg className={ART_CLASS} viewBox={`0 0 ${drawing.width} ${drawing.height}`} aria-hidden="true">
        <defs dangerouslySetInnerHTML={{ __html: allPatternsSvg() }} />
        <rect className={`bg ${drawing.background}`} width={drawing.width} height={drawing.height} />
        {drawing.grid && <rect className="grid" width={drawing.width} height={drawing.height} />}
        {drawing.shapes.map((shape, index) => (
          <ShapeView key={index} shape={shape} />
        ))}
      </svg>
    </>
  );
}

/**
 * One shape, as the same element the saved SVG has. With `hitArea`, a line
 * also gets a wide invisible stroke, so it is easy to click.
 */
function ShapeView({ shape, index, hitArea = false }: { shape: Shape; index?: number; hitArea?: boolean }) {
  const { tag, attributes, text } = shapeElement(shape);
  const { class: className, ...rest } = attributes;
  const element = createElement(tag, { className, ...rest, 'data-shape': index }, text);
  if (!hitArea || shape.kind !== 'line') return element;
  return (
    <>
      {element}
      <polyline points={rest.points} data-shape={index} className="drawing-hit" />
    </>
  );
}

const SELECTION_PADDING = 8;

function SelectionBox({ shape }: { shape: Shape }) {
  const bounds = shapeBounds(shape);
  return (
    <rect
      className="drawing-selection"
      x={bounds.x - SELECTION_PADDING}
      y={bounds.y - SELECTION_PADDING}
      width={bounds.width + SELECTION_PADDING * 2}
      height={bounds.height + SELECTION_PADDING * 2}
    />
  );
}

/** Font sizes for the label swatches: the labels' own sizes would not fit. */
const SWATCH_FONT_SIZES: Record<LabelSize, number> = { small: 11, medium: 16, large: 24 };

/** A small picture of a style, drawn with the drawing's own stylesheet. */
function StyleSwatch({ kind, style }: { kind: ShapeKind; style: string }) {
  if (kind === 'rect' || kind === 'ellipse' || kind === 'area') {
    // Zoomed out further than the others, so a couple of tiles of the fill's texture show.
    return (
      <svg className={`${ART_CLASS} drawing-swatch`} viewBox="0 0 120 75" aria-hidden="true">
        {kind === 'ellipse' ? (
          <ellipse className={style} cx="60" cy="37.5" rx="56" ry="33" />
        ) : (
          <rect className={style} x="4" y="4" width="112" height="67" rx="4" />
        )}
      </svg>
    );
  }
  return (
    <svg className={`${ART_CLASS} drawing-swatch`} viewBox="0 0 48 30" aria-hidden="true">
      {kind === 'line' ? (
        <polyline className={style} points="5,24 18,9 30,20 43,6" />
      ) : (
        <text className={style} x="24" y="15" style={{ fontSize: SWATCH_FONT_SIZES[style as LabelSize] }}>
          Aa
        </text>
      )}
    </svg>
  );
}
