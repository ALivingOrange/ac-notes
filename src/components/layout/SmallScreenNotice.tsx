import { useEffect, useState } from 'react';
import { loadPreference, savePreference } from '../../lib/preferences';
import {
  showSmallScreenNotice,
  SMALL_SCREEN_DISMISSED_KEY,
  TOUCH_ONLY_QUERY,
  type ScreenInfo,
} from '../../lib/smallScreen';

function readScreen(): ScreenInfo {
  const touchOnly = typeof window.matchMedia === 'function' && window.matchMedia(TOUCH_ONLY_QUERY).matches;
  return { width: window.innerWidth, touchOnly };
}

/** The window's width and pointer kind, updated when the window is resized. */
function useScreenInfo(): ScreenInfo {
  const [screen, setScreen] = useState(readScreen);
  useEffect(() => {
    const update = () => setScreen(readScreen());
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);
  return screen;
}

/**
 * A full-window notice on a small or touch-only screen, saying the app is built
 * for desktop browsers. "Continue anyway" hides it for good in this browser.
 * It covers the app rather than replacing it, so nothing being edited is lost
 * when a window is made narrow. Tutorial pop-ups don't show over it.
 */
export function SmallScreenNotice() {
  const screen = useScreenInfo();
  const [dismissed, setDismissed] = useState(() => loadPreference(SMALL_SCREEN_DISMISSED_KEY) === 'yes');

  if (!showSmallScreenNotice(screen, dismissed)) return null;

  function continueAnyway() {
    savePreference(SMALL_SCREEN_DISMISSED_KEY, 'yes');
    setDismissed(true); // also works when storage is blocked, until the next visit
  }

  return (
    <div className="small-screen-notice" role="dialog" aria-modal="true" aria-labelledby="small-screen-title">
      <div className="small-screen-card">
        <h1 id="small-screen-title">Built for desktop</h1>
        <p>At the moment, AC Notes is built for desktop browsers. On a small screen some things won’t fit or work.</p>
        <button type="button" className="primary-button" autoFocus onClick={continueAnyway}>
          Continue anyway
        </button>
      </div>
    </div>
  );
}
