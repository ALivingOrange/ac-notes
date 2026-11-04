/**
 * Whether a web-link pin may be opened: only http(s). Imported backups can hold
 * any text here, such as `javascript:`, `data:`, or a link that starts another
 * program. Parsing (rather than matching the text) sees what the browser would:
 * it ignores the spaces, tabs, and capitals used to hide a scheme.
 */
export function isWebUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:';
  } catch {
    return false;
  }
}
