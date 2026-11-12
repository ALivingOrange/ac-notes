/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { appearanceProperties, DEFAULT_APPEARANCE } from '../lib/appearance';

// Read from disk: vitest turns a CSS import into an empty string.
const css = readFileSync(new URL('./theme.css', import.meta.url), 'utf8');

/** The declarations inside the block that starts with `selector {`, without color-scheme. */
function declarations(selector: string): string[] {
  const start = css.indexOf(`${selector} {`);
  expect(start).toBeGreaterThanOrEqual(0);
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('}', start));
  return body
    .replace(/\/\*[\s\S]*?\*\//g, '') // comments
    .split(';')
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('color-scheme'));
}

describe('theme.css', () => {
  it('starts with the default style, as applyAppearance would set it', () => {
    const inCss = new Map(
      declarations(':root').map((line) => {
        const colon = line.indexOf(':');
        return [
          line.slice(0, colon).trim(),
          line
            .slice(colon + 1)
            .trim()
            .replace(/\s+/g, ' '),
        ] as const;
      }),
    );
    for (const [name, value] of Object.entries(appearanceProperties(DEFAULT_APPEARANCE))) {
      expect(inCss.get(name), name).toBe(value);
    }
  });

  it('has the same dark colors for a dark device and for dark chosen in Settings', () => {
    const device = declarations(":root:not([data-theme='light'])");
    expect(device.length).toBeGreaterThan(10);
    expect(declarations(":root[data-theme='dark']")).toEqual(device);
  });
});
