// Frontmatter: the YAML block at the top of a note. Only the simple forms
// notes use are read.

/** One top-level property. Lists keep their items; other values are a single string. */
export interface FrontmatterEntry {
  key: string;
  values: string[];
}

export const FRONTMATTER = /^---[ \t]*\n(?:([\s\S]*?)\n)?(?:---|\.\.\.)[ \t]*(?:\n|$)/;

/** Removes YAML quotes from a single value. */
function unquote(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).replace(/\\(["\\])/g, '$1');
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

/** `[a, "b, c", d]` → ["a", "b, c", "d"]. Commas inside quotes don't split. */
function splitFlowList(inner: string): string[] {
  return (inner.match(/"(?:[^"\\]|\\.)*"|'(?:[^']|'')*'|[^,]+/g) ?? []).map(unquote).filter((item) => item !== '');
}

/**
 * Reads the small part of YAML that notes use: `key: value`, `key: [a, b]`,
 * `key:` followed by `- item` lines, and `|`/`>` blocks. Anything else nested
 * under a key is kept as its trimmed lines, so no text is lost.
 */
export function parseFrontmatter(yaml: string): FrontmatterEntry[] {
  const lines = yaml.split('\n');
  const entries: FrontmatterEntry[] = [];
  let index = 0;
  while (index < lines.length) {
    const match = /^([^\s#:-][^:]*?)\s*:(?:[ \t]+(.*?))?\s*$/.exec(lines[index] ?? '');
    index += 1;
    if (!match) continue;

    const block: string[] = [];
    while (index < lines.length && /^(?:\s+\S|-\s)/.test(lines[index] ?? '')) {
      block.push(lines[index] ?? '');
      index += 1;
    }

    const inline = match[2] ?? '';
    let values: string[];
    if (/^[|>][+-]?$/.test(inline)) {
      values = [block.map((line) => line.trim()).join(inline.startsWith('|') ? '\n' : ' ')];
    } else if (inline.startsWith('[') && !inline.startsWith('[[') && inline.endsWith(']')) {
      values = splitFlowList(inline.slice(1, -1));
    } else if (inline !== '') {
      values = [unquote(inline)];
    } else {
      values = block.map((line) => unquote(line.trim().replace(/^-\s*/, '')));
    }
    entries.push({ key: (match[1] ?? '').trim(), values: values.filter((value) => value !== '') });
  }
  return entries;
}
