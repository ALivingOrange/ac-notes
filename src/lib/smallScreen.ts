// The app is built for desktop browsers. On a narrow window, or a device with
// only a touch screen, it shows one notice saying so, which the user can wave
// away for good (per browser).

/** Windows narrower than this get the notice. The sidebar, a note, and its side panel need about this much. */
export const SMALL_SCREEN_MAX_WIDTH_PX = 900;

/** Preference key: set once the user has chosen "Continue anyway". */
export const SMALL_SCREEN_DISMISSED_KEY = 'smallScreenDismissed';

/** Media query for a device whose only pointers are coarse (touch), with no mouse or trackpad. */
export const TOUCH_ONLY_QUERY = '(pointer: coarse) and (not (any-pointer: fine))';

export interface ScreenInfo {
  /** Window width in CSS pixels. */
  width: number;
  /** Whether every pointer is coarse (a touch screen with no mouse). */
  touchOnly: boolean;
}

/** Whether the screen is one the app isn't built for. */
export function isSmallScreen(screen: ScreenInfo): boolean {
  return screen.width < SMALL_SCREEN_MAX_WIDTH_PX || screen.touchOnly;
}

/** Whether to show the notice: on a small screen, until the user continues. */
export function showSmallScreenNotice(screen: ScreenInfo, dismissed: boolean): boolean {
  return !dismissed && isSmallScreen(screen);
}
