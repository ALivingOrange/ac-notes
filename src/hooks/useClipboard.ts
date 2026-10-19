import { useState } from 'react';

/**
 * Copies text to the clipboard. If the browser doesn't allow it, `fallback`
 * holds the text so the page can show it for copying by hand (CopyResult).
 */
export function useClipboard() {
  /** What was copied last, e.g. "the key", for "Copied the key." */
  const [copied, setCopied] = useState<string>();
  const [fallback, setFallback] = useState<string>();

  async function copy(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      setFallback(undefined);
      setCopied(what);
    } catch {
      // No clipboard access (an insecure page, or the user said no).
      setCopied(undefined);
      setFallback(text);
    }
  }

  return { copy, copied, fallback };
}
