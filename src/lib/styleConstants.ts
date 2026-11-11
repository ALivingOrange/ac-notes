// Sizes and durations that both the stylesheets and the code need. They are
// defined only here: `applyStyleConstants` (called once at startup, in
// main.tsx) sets each one as a CSS custom property on the page's root element,
// and the CSS uses the property. Numbers only the CSS needs are custom
// properties in the CSS itself (the top of styles/maps.css).

/** The pin bubble (.map-pin-bubble): its outer size and its white border. */
export const PIN_BUBBLE_SIZE_PX = 144;
export const PIN_BUBBLE_BORDER_PX = 3;
/** The map image inside the bubble's border. */
export const PIN_BUBBLE_IMAGE_PX = PIN_BUBBLE_SIZE_PX - 2 * PIN_BUBBLE_BORDER_PX;

/**
 * Leaving a map for a note opened from a pin (the map blurs) and leaving that
 * note (it pops back into the pin). The next page opens when this is over.
 */
export const LEAVE_ANIMATION_MS = 180;

/** The pin popover (.pin-popover): its width and maximum height. */
export const PIN_POPOVER_WIDTH_REM = 18;
export const PIN_POPOVER_MAX_HEIGHT_REM = 20;

/** The link and pin preview (.hover-card): its width and maximum height. */
export const HOVER_CARD_WIDTH_REM = 22;
export const HOVER_CARD_MAX_HEIGHT_REM = 18;

/** The custom properties `applyStyleConstants` sets, by name. */
export function styleConstantProperties(): Record<string, string> {
  return {
    '--pin-bubble-size': `${PIN_BUBBLE_SIZE_PX}px`,
    '--pin-bubble-border': `${PIN_BUBBLE_BORDER_PX}px`,
    '--leave-animation-duration': `${LEAVE_ANIMATION_MS}ms`,
    '--pin-popover-width': `${PIN_POPOVER_WIDTH_REM}rem`,
    '--pin-popover-max-height': `${PIN_POPOVER_MAX_HEIGHT_REM}rem`,
    '--hover-card-width': `${HOVER_CARD_WIDTH_REM}rem`,
    '--hover-card-max-height': `${HOVER_CARD_MAX_HEIGHT_REM}rem`,
  };
}

/** Sets the constants above as CSS custom properties on `root`, for the stylesheets to use. */
export function applyStyleConstants(root: HTMLElement): void {
  for (const [name, value] of Object.entries(styleConstantProperties())) {
    root.style.setProperty(name, value);
  }
}

/** A length in rem as pixels, at the page's current root font size. */
export function remToPx(rem: number): number {
  return rem * parseFloat(getComputedStyle(document.documentElement).fontSize);
}
