import { describe, expect, it } from 'vitest';
import { worldMapSvg } from '../sample/sampleMaps';
import {
  addShape,
  canCrop,
  cropBox,
  cropCenter,
  cropDrawing,
  pointInCrop,
  shapeShowsIn,
  type Bounds,
  drawingCss,
  drawingToSvg,
  emptyDrawing,
  moveShape,
  moveShapeOrder,
  shapeBounds,
  parseDrawingSvg,
  simplifyPoints,
  type Drawing,
  type Shape,
} from './drawing';

const forest: Shape = { kind: 'area', style: 'forest', points: [10, 10, 200, 20, 120, 180] };
const tavern: Shape = { kind: 'rect', style: 'building', x: 300, y: 300, width: 150, height: 100 };
const road: Shape = { kind: 'line', style: 'road', points: [0, 500, 800, 450, 1600, 520] };
const label: Shape = { kind: 'label', style: 'large', x: 800, y: 120, text: 'Port Vell' };

function sampleDrawing(): Drawing {
  return { ...emptyDrawing('wide'), background: 'water', grid: true, shapes: [forest, tavern, road, label] };
}

describe('drawingToSvg / parseDrawingSvg', () => {
  it('reads back exactly the drawing it wrote', () => {
    const drawing = sampleDrawing();
    expect(parseDrawingSvg(drawingToSvg(drawing))).toEqual(drawing);
  });

  it('reads back an empty drawing without a grid', () => {
    const drawing = emptyDrawing('tall');
    expect(parseDrawingSvg(drawingToSvg(drawing))).toEqual(drawing);
  });

  it('escapes label text, so it can hold any characters', () => {
    const tricky: Shape = { ...label, text: 'Fish & <Chips> "R" Us </text><rect' };
    const drawing = { ...emptyDrawing(), shapes: [tricky] };
    const svg = drawingToSvg(drawing);
    expect(svg).not.toContain('<Chips>');
    expect(parseDrawingSvg(svg)).toEqual(drawing);
  });

  it('refuses SVGs it did not write', () => {
    expect(parseDrawingSvg(worldMapSvg())).toBeNull();
    expect(parseDrawingSvg('not an svg')).toBeNull();
  });

  it('refuses a drawing with something it does not recognize, rather than dropping it', () => {
    const svg = drawingToSvg(sampleDrawing()).replace('class="road"', 'class="lava"');
    expect(parseDrawingSvg(svg)).toBeNull();
  });

  it('includes only the texture patterns the drawing uses', () => {
    const svg = drawingToSvg(sampleDrawing()); // water background, a forest, a building
    expect(svg).toContain('<pattern id="drawing-water"');
    expect(svg).toContain('<pattern id="drawing-forest"');
    expect(svg).not.toContain('drawing-grass"');
    expect(svg).not.toContain('<pattern id="drawing-mountain"');
    expect(drawingToSvg(emptyDrawing())).not.toContain('<pattern');
  });

  it('reads back past the textures, whose patterns hold elements of their own', () => {
    const peaks: Shape = { ...forest, style: 'mountain' };
    const field: Shape = { ...tavern, style: 'grass' };
    const drawing: Drawing = { ...emptyDrawing(), shapes: [peaks, field] };
    expect(parseDrawingSvg(drawingToSvg(drawing))).toEqual(drawing);
  });

  it('stays small: styles are classes and coordinates whole pixels', () => {
    const shapes = Array.from({ length: 50 }, (_, i): Shape => ({ ...tavern, x: i * 20 }));
    const svg = drawingToSvg({ ...emptyDrawing(), shapes });
    expect(svg.length).toBeLessThan(5000);
  });
});

describe('drawingCss', () => {
  it('puts the scope in front of every selector, leaving the rules alone', () => {
    const css = drawingCss('.canvas');
    expect(css).toContain('.canvas rect,.canvas ellipse,.canvas polygon{');
    expect(css).toContain("font-family:Georgia,'Times New Roman',serif");
    expect(drawingCss()).toContain('rect,ellipse,polygon{');
  });
});

describe('addShape', () => {
  it('keeps areas under rectangles under lines under labels, newest on top within each', () => {
    const newerForest: Shape = { ...forest, style: 'grass' };
    let shapes: Shape[] = [];
    for (const shape of [label, road, tavern, forest, newerForest]) shapes = addShape(shapes, shape);
    expect(shapes).toEqual([forest, newerForest, tavern, road, label]);
  });
});

describe('moveShape', () => {
  it('moves every point of a line', () => {
    expect(moveShape(road, 5, -10)).toEqual({ ...road, points: [5, 490, 805, 440, 1605, 510] });
  });

  it('moves a rectangle by its corner', () => {
    expect(moveShape(tavern, 10, 20)).toMatchObject({ x: 310, y: 320, width: 150, height: 100 });
  });
});

describe('simplifyPoints', () => {
  it('drops points that lie on the line', () => {
    const points = Array.from({ length: 20 }, (_, i) => ({ x: i * 10, y: i * 5 }));
    expect(simplifyPoints(points, 1)).toEqual([points[0], points[19]]);
  });

  it('keeps corners', () => {
    const points = [
      { x: 0, y: 0 },
      { x: 50, y: 0.5 },
      { x: 100, y: 0 },
      { x: 100, y: 100 },
    ];
    expect(simplifyPoints(points, 1)).toEqual([points[0], points[2], points[3]]);
  });
});

describe('ellipses', () => {
  const pond: Shape = { kind: 'ellipse', style: 'water', cx: 400, cy: 300, rx: 120, ry: 60 };

  it('survive a round trip through the SVG', () => {
    const drawing = { ...emptyDrawing(), shapes: [pond, tavern] };
    expect(parseDrawingSvg(drawingToSvg(drawing))).toEqual(drawing);
  });

  it('move by their center and are bounded by their box', () => {
    expect(moveShape(pond, 10, -20)).toMatchObject({ cx: 410, cy: 280 });
    expect(shapeBounds(pond)).toEqual({ x: 280, y: 240, width: 240, height: 120 });
  });

  it('start in the same layer as rectangles', () => {
    expect(addShape(addShape([], pond), tavern)).toEqual([pond, tavern]);
    expect(addShape([tavern, road], pond)).toEqual([tavern, pond, road]);
  });
});

describe('moveShapeOrder', () => {
  it('swaps a shape with its neighbor and follows it', () => {
    expect(moveShapeOrder([forest, tavern, road], 0, 1)).toEqual({ shapes: [tavern, forest, road], index: 1 });
    expect(moveShapeOrder([forest, tavern, road], 2, -1)).toEqual({ shapes: [forest, road, tavern], index: 1 });
  });

  it('does nothing at either end', () => {
    const shapes = [forest, tavern];
    expect(moveShapeOrder(shapes, 1, 1)).toEqual({ shapes, index: 1 });
    expect(moveShapeOrder(shapes, 0, -1)).toEqual({ shapes, index: 0 });
  });
});

describe('cutting out a part', () => {
  const box: Bounds = { x: 400, y: 250, width: 400, height: 250 };

  it('rounds a box to whole pixels and keeps it inside the drawing', () => {
    const size = { width: 1600, height: 1000 };
    expect(cropBox(size, { x: 10.4, y: 20.6, width: 100, height: 50.3 })).toEqual({
      x: 10,
      y: 21,
      width: 100,
      height: 50,
    });
    expect(cropBox(size, { x: -50, y: 900, width: 300, height: 400 })).toEqual({
      x: 0,
      y: 900,
      width: 250,
      height: 100,
    });
  });

  it('cuts out boxes of at least the smallest size', () => {
    expect(canCrop({ x: 0, y: 0, width: 40, height: 40 })).toBe(true);
    expect(canCrop({ x: 0, y: 0, width: 39, height: 400 })).toBe(false);
    expect(canCrop({ x: 0, y: 0, width: 400, height: 39 })).toBe(false);
  });

  it('scales the box up and moves the shapes in it', () => {
    const rect: Shape = { kind: 'rect', style: 'building', x: 500, y: 300, width: 100, height: 50 };
    const ellipse: Shape = { kind: 'ellipse', style: 'water', cx: 600, cy: 400, rx: 20, ry: 10 };
    const text: Shape = { kind: 'label', style: 'small', x: 450, y: 260, text: 'Inn' };
    const drawing: Drawing = {
      ...emptyDrawing('wide'),
      background: 'water',
      grid: true,
      shapes: [rect, ellipse, text],
    };
    expect(cropDrawing(drawing, box)).toEqual({
      width: 1600,
      height: 1000,
      background: 'water',
      grid: true,
      shapes: [
        { kind: 'rect', style: 'building', x: 400, y: 200, width: 400, height: 200 },
        { kind: 'ellipse', style: 'water', cx: 800, cy: 600, rx: 80, ry: 40 },
        { kind: 'label', style: 'small', x: 200, y: 40, text: 'Inn' },
      ],
    });
  });

  it('makes a tall box tall', () => {
    const cut = cropDrawing(emptyDrawing('wide'), { x: 0, y: 0, width: 100, height: 200 });
    expect(cut.width).toBe(800);
    expect(cut.height).toBe(1600);
  });

  it('keeps rectangles that touched touching', () => {
    const left: Shape = { kind: 'rect', style: 'land', x: 401, y: 260, width: 33, height: 20 };
    const right: Shape = { ...left, x: 434 };
    const cut = cropDrawing({ ...emptyDrawing(), shapes: [left, right] }, { x: 400, y: 250, width: 300, height: 100 });
    const [a, b] = cut.shapes;
    if (a?.kind !== 'rect' || b?.kind !== 'rect') throw new Error('expected rectangles');
    expect(a.x + a.width).toBe(b.x);
  });

  it('drops shapes outside the box and keeps the whole of ones that cross its edge', () => {
    const outside: Shape = { kind: 'rect', style: 'land', x: 0, y: 0, width: 100, height: 100 };
    const crossing: Shape = { kind: 'line', style: 'road', points: [300, 300, 500, 300] };
    const cut = cropDrawing({ ...emptyDrawing(), shapes: [outside, crossing] }, box);
    expect(cut.shapes).toEqual([{ kind: 'line', style: 'road', points: [-400, 200, 400, 200] }]);
  });

  it('drops a line that goes around the box, though its bounding box covers it', () => {
    const around: Shape = { kind: 'line', style: 'road', points: [0, 0, 0, 900, 1500, 900] };
    expect(shapeShowsIn(around, box)).toBe(false);
    expect(shapeShowsIn({ ...around, points: [500, 300, 600, 400] }, box)).toBe(true);
  });

  it('keeps an area that surrounds the box and drops one beside it', () => {
    const surrounding: Shape = { kind: 'area', style: 'water', points: [0, 0, 1600, 0, 1600, 1000, 0, 1000] };
    const beside: Shape = { kind: 'area', style: 'water', points: [900, 0, 1200, 0, 1200, 300] };
    expect(shapeShowsIn(surrounding, box)).toBe(true);
    expect(shapeShowsIn(beside, box)).toBe(false);
    expect(shapeShowsIn({ ...surrounding, points: [450, 300, 700, 300, 700, 450] }, box)).toBe(true);
  });

  it('drops an ellipse whose curve misses the box corner its bounding box overlaps', () => {
    const corner: Shape = { kind: 'ellipse', style: 'water', cx: 350, cy: 200, rx: 60, ry: 60 };
    expect(shapeShowsIn(corner, box)).toBe(false);
    expect(shapeShowsIn({ ...corner, cx: 380, cy: 230 }, box)).toBe(true);
    expect(shapeShowsIn({ ...corner, rx: 0 }, box)).toBe(false);
  });

  it('keeps a rectangle only if it overlaps the box, not if it just touches', () => {
    const touching: Shape = { kind: 'rect', style: 'land', x: 800, y: 250, width: 50, height: 50 };
    expect(shapeShowsIn(touching, box)).toBe(false);
    expect(shapeShowsIn({ ...touching, x: 799 }, box)).toBe(true);
  });

  it('keeps a label only if its middle is inside the box', () => {
    const near: Shape = { kind: 'label', style: 'large', x: 395, y: 300, text: 'A very long name that reaches in' };
    expect(shapeShowsIn(near, box)).toBe(false);
    expect(shapeShowsIn({ ...near, x: 400 }, box)).toBe(true);
  });

  it('reads back a cut-out with off-canvas coordinates', () => {
    const road: Shape = { kind: 'line', style: 'road', points: [300, 300, 500, 300, 500, 900] };
    const pond: Shape = { kind: 'ellipse', style: 'water', cx: 790, cy: 260, rx: 60, ry: 30 };
    const cut = cropDrawing({ ...emptyDrawing(), shapes: [road, pond] }, box);
    expect(cut.shapes).toHaveLength(2);
    expect(parseDrawingSvg(drawingToSvg(cut))).toEqual(cut);
  });

  it('places a point of the drawing in the cut-out', () => {
    const size = { width: 1600, height: 1000 };
    expect(pointInCrop(size, box, { x: 37.5, y: 35 })).toEqual({ x: 50, y: 40 });
    expect(pointInCrop(size, box, { x: 25, y: 25 })).toEqual({ x: 0, y: 0 });
    expect(pointInCrop(size, box, { x: 24, y: 30 })).toBeUndefined();
  });

  it('finds the middle of the box', () => {
    expect(cropCenter({ width: 1600, height: 1000 }, box)).toEqual({ x: 37.5, y: 37.5 });
  });
});
