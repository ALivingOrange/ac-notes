// Finds the pixel position of a character inside a <textarea>, so the `[[`
// autocomplete can open next to the text. Textareas don't expose this, so we
// copy the textarea's text and styles into a hidden <div> and measure there.

const COPIED_STYLES = [
  'boxSizing',
  'width',
  'height',
  'overflowX',
  'overflowY',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'paddingTop',
  'paddingRight',
  'paddingBottom',
  'paddingLeft',
  'fontFamily',
  'fontSize',
  'fontStyle',
  'fontWeight',
  'lineHeight',
  'letterSpacing',
  'wordSpacing',
  'textIndent',
  'textTransform',
  'tabSize',
] as const;

/** Position of character `index`, relative to the textarea's top-left border corner (ignoring scroll). */
export function getCaretCoordinates(
  textarea: HTMLTextAreaElement,
  index: number,
): { top: number; left: number; lineHeight: number } {
  const style = window.getComputedStyle(textarea);
  const mirror = document.createElement('div');
  for (const property of COPIED_STYLES) {
    mirror.style[property] = style[property];
  }
  mirror.style.position = 'absolute';
  mirror.style.visibility = 'hidden';
  mirror.style.top = '0';
  mirror.style.left = '-9999px';
  mirror.style.whiteSpace = 'pre-wrap';
  mirror.style.overflowWrap = 'break-word';

  mirror.textContent = textarea.value.slice(0, index);
  // The rest of the text keeps line wrapping the same as in the textarea.
  const marker = document.createElement('span');
  marker.textContent = textarea.value.slice(index) || '.';
  mirror.appendChild(marker);

  document.body.appendChild(mirror);
  const borderTop = parseFloat(style.borderTopWidth) || 0;
  const borderLeft = parseFloat(style.borderLeftWidth) || 0;
  const coordinates = {
    top: marker.offsetTop + borderTop,
    left: marker.offsetLeft + borderLeft,
    lineHeight: parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2,
  };
  mirror.remove();
  return coordinates;
}
