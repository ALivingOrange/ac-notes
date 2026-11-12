import { describe, expect, it } from 'vitest';
import { PIN_BUBBLE_IMAGE_PX, styleConstantProperties } from './styleConstants';

describe('style constants', () => {
  it('fits the bubble image inside its border', () => {
    expect(PIN_BUBBLE_IMAGE_PX).toBe(138);
  });

  it('gives the stylesheets each value with its unit', () => {
    expect(styleConstantProperties()).toEqual({
      '--pin-bubble-size': '144px',
      '--pin-bubble-border': '3px',
      '--leave-animation-duration': '180ms',
      '--pin-popover-width': '18rem',
      '--pin-popover-max-height': '20rem',
      '--hover-card-width': '22rem',
      '--hover-card-max-height': '18rem',
    });
  });
});
