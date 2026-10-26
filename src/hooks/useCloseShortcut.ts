import { useEffect, useRef } from 'react';
import { isTyping } from '../lib/isTyping';
import { matchesShortcut } from '../lib/shortcuts';
import { useSettings } from './useSettings';

/**
 * Calls `onClose` when the close shortcut (Escape unless changed in Settings)
 * is pressed. Typing in a field or a dialog is left alone, and so is a press
 * something else already handled (like hiding a link preview).
 */
export function useCloseShortcut(onClose: (() => void) | undefined): void {
  const keys = useSettings().shortcuts.close;
  // The latest onClose, so the listener isn't re-attached on every render.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || isTyping(event.target)) return;
      if (event.target instanceof Element && event.target.closest('dialog')) return;
      if (!onCloseRef.current || !matchesShortcut(event, keys, false)) return;
      event.preventDefault();
      onCloseRef.current();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [keys]);
}
