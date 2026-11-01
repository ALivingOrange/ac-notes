import { describe, expect, it } from 'vitest';
import { worldMapSvg } from '../sample/sampleMaps';
import {
  addShape,
  drawingCss,
  drawingToSvg,
  emptyDrawing,
  moveShape,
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
    expect(css).toContain('.canvas rect,.canvas polygon{');
    expect(css).toContain("font-family:Georgia,'Times New Roman',serif");
    expect(drawingCss()).toContain('rect,polygon{');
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
