// Code blocks, which every rule leaves alone.

export const CODE = /^(```|~~~)[\s\S]*?(?:^\1[^\n]*$|(?![\s\S]))|`[^`\n]+`/gm;

/** Like String.replace with a function, but the function gets the whole match array. */
export function replaceMatches(text: string, pattern: RegExp, replace: (match: RegExpMatchArray) => string): string {
  let result = '';
  let start = 0;
  for (const match of text.matchAll(pattern)) {
    result += text.slice(start, match.index) + replace(match);
    start = match.index + match[0].length;
  }
  return result + text.slice(start);
}

/** Applies `change` to the parts of `text` that aren't code blocks or inline code. */
export function outsideCode(text: string, change: (prose: string) => string): string {
  let result = '';
  let start = 0;
  for (const match of text.matchAll(CODE)) {
    result += change(text.slice(start, match.index)) + match[0];
    start = match.index + match[0].length;
  }
  return result + change(text.slice(start));
}
