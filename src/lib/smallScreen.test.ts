import { describe, expect, it } from 'vitest';
import { isSmallScreen, showSmallScreenNotice, SMALL_SCREEN_MAX_WIDTH_PX } from './smallScreen';

describe('isSmallScreen', () => {
  it('is true below the width limit', () => {
    expect(isSmallScreen({ width: SMALL_SCREEN_MAX_WIDTH_PX - 1, touchOnly: false })).toBe(true);
    expect(isSmallScreen({ width: 375, touchOnly: false })).toBe(true);
  });

  it('is false at or above the width limit with a mouse', () => {
    expect(isSmallScreen({ width: SMALL_SCREEN_MAX_WIDTH_PX, touchOnly: false })).toBe(false);
    expect(isSmallScreen({ width: 1280, touchOnly: false })).toBe(false);
  });

  it('is true on a touch-only device of any width', () => {
    expect(isSmallScreen({ width: 1366, touchOnly: true })).toBe(true);
  });
});

describe('showSmallScreenNotice', () => {
  it('shows on a small screen until dismissed', () => {
    const phone = { width: 375, touchOnly: true };
    expect(showSmallScreenNotice(phone, false)).toBe(true);
    expect(showSmallScreenNotice(phone, true)).toBe(false);
  });

  it('never shows on a desktop window', () => {
    expect(showSmallScreenNotice({ width: 1280, touchOnly: false }, false)).toBe(false);
  });
});
