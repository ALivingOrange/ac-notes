// Fields and tags written in a note's body.

import { CODE } from './codeBlocks';
import { normalizeKey } from './names';

/** A `key: value` found in the frontmatter or on one line of the body. */
export interface FieldCandidate {
  key: string;
  values: string[];
  frontmatterIndex?: number;
  lineIndex?: number;
}

/** Ways of writing a field on one line, tried in order. Group 1 is the key, group 2 the value. */
const FIELD_LINES = [
  // Dataview: `Key:: value`
  /^\s*(?:[-*+]\s+)?([^:\n[\]]{1,40}?)::\s*(.*)$/,
  // `**Key:** value` or `**Key**: value` (also with __)
  /^\s*(?:[-*+]\s+)?(?:\*\*|__)([^*_:\n]{1,40}?)(?::(?:\*\*|__)|(?:\*\*|__):)\s*(.*)$/,
  // A two-column table row: `| Key | value |`
  /^\s*\|\s*([^|:\n]{1,40}?):?\s*\|\s*([^|]*?)\s*\|\s*$/,
  // Plain `Key: value`, where the key is a few words
  /^\s*(?:[-*+]\s+)?(\p{L}[\p{L}\p{N} '’/&-]{0,39}?):\s+(\S.*)$/u,
];

export function bodyFieldCandidates(lines: readonly string[]): FieldCandidate[] {
  const candidates: FieldCandidate[] = [];
  let inCode = false;
  lines.forEach((line, lineIndex) => {
    if (/^\s*(```|~~~)/.test(line)) inCode = !inCode;
    if (inCode) return;
    for (const pattern of FIELD_LINES) {
      const match = pattern.exec(line);
      const key = normalizeKey(match?.[1] ?? '');
      if (match && /\p{L}/u.test(key)) {
        candidates.push({ key, values: [(match[2] ?? '').trim()], lineIndex });
        return;
      }
    }
  });
  return candidates;
}

/** `#tag` and `#nested/tag` in the text, outside code. Headings (`# Title`) and `#123` aren't tags. */
export function inlineTags(body: string): string[] {
  const prose = body.replace(CODE, ' ');
  return [...prose.matchAll(/(?:^|[\s(,])#([\p{L}_][\p{L}\p{N}_/-]*)/gu)].map((match) => match[1] ?? '');
}

const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_DIVIDER = /^\s*\|(?:\s*:?-+:?\s*\|)+\s*$/;

/**
 * Whether line `index` is the header or divider of a table whose rows all
 * became fields, so that no empty table is left behind.
 */
export function isEmptiedTableHeader(
  lines: readonly string[],
  index: number,
  consumed: ReadonlySet<number | undefined>,
): boolean {
  const divider = TABLE_DIVIDER.test(lines[index] ?? '') ? index : index + 1;
  if (!TABLE_DIVIDER.test(lines[divider] ?? '') || !TABLE_ROW.test(lines[divider - 1] ?? '')) return false;
  let row = divider + 1;
  if (!consumed.has(row)) return false;
  while (TABLE_ROW.test(lines[row] ?? '')) {
    if (!consumed.has(row)) return false;
    row += 1;
  }
  return true;
}

/** `**bold**` markers and surrounding space removed from a text value. */
export function cleanText(value: string): string {
  return value.replace(/^(\*\*|__)|(\*\*|__)$/g, '').trim();
}
