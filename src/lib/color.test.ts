import { describe, expect, it } from 'vitest';
import { hexToOklch, oklchToHex, readableTextOn } from './color';

describe('hexToOklch', () => {
  it('converts a known color', () => {
    const { l, c, h } = hexToOklch('#2f6fdf');
    expect(l).toBeCloseTo(0.564, 2);
    expect(c).toBeCloseTo(0.183, 2);
    expect(Math.abs(h - 260.7)).toBeLessThan(0.5);
  });

  it('gives white full lightness and no chroma', () => {
    const { l, c } = hexToOklch('#ffffff');
    expect(l).toBeCloseTo(1, 3);
    expect(c).toBeCloseTo(0, 3);
  });
});

describe('oklchToHex', () => {
  it('round-trips through OKLCH', () => {
    for (const hex of ['#000000', '#ffffff', '#2f6fdf', '#ff0000', '#12ab9c', '#c8a96a', '#808080']) {
      expect(oklchToHex(hexToOklch(hex))).toBe(hex);
    }
  });

  it('clamps colors outside sRGB', () => {
    expect(oklchToHex({ l: 0.7, c: 0.5, h: 150 })).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe('readableTextOn', () => {
  it('picks the text that reads better', () => {
    expect(readableTextOn('#ffffff')).toBe('#0e1420');
    expect(readableTextOn('#000000')).toBe('#ffffff');
    expect(readableTextOn('#2f6fdf')).toBe('#ffffff');
  });
});
