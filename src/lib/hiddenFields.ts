// Changing a note's template keeps the old fields' values but doesn't show
// them. These say which values are hidden, and which templates show them.

import {
  MAIN_IMAGE_FIELD_KEY,
  SESSION_NUMBER_FIELD_KEY,
  TAGS_FIELD_KEY,
  TEMPLATE_LABELS,
  TEMPLATE_TYPES,
  TEMPLATES,
  type FieldValue,
  type TemplateType,
} from '../db/schema';
import { plural } from './format';

export interface HiddenFields {
  /** Labels of the filled fields the template doesn't show, in template order (unknown keys last, by key). */
  labels: string[];
  /**
   * Templates that show them, in the fixed template order: every template that
   * has all of them if any does (`allInOne`), else every template with at least one.
   */
  templates: TemplateType[];
  allInOne: boolean;
}

/** Every template field key in a fixed order: templates in `TEMPLATE_TYPES` order, then field order. */
function knownKeys(): string[] {
  const keys: string[] = [];
  for (const template of TEMPLATE_TYPES) {
    for (const field of TEMPLATES[template]) if (!keys.includes(field.key)) keys.push(field.key);
  }
  return keys;
}

/** The label a key has in the first template (in fixed order) that has it; the key itself if none does. */
function labelOf(key: string): string {
  for (const template of TEMPLATE_TYPES) {
    const field = TEMPLATES[template].find((candidate) => candidate.key === key);
    if (field) return field.label;
  }
  return key;
}

function isFilled(value: FieldValue | undefined): boolean {
  return typeof value === 'string' ? value.trim() !== '' : value !== undefined;
}

/** The note's filled fields that `template` doesn't show, or undefined if there are none. */
export function hiddenFields(template: TemplateType, fields: Record<string, FieldValue>): HiddenFields | undefined {
  const shown = new Set(TEMPLATES[template].map((field) => field.key));
  const hidden = Object.keys(fields).filter(
    (key) =>
      key !== MAIN_IMAGE_FIELD_KEY &&
      key !== TAGS_FIELD_KEY &&
      key !== SESSION_NUMBER_FIELD_KEY &&
      !shown.has(key) &&
      isFilled(fields[key]),
  );
  if (hidden.length === 0) return undefined;

  const order = knownKeys();
  const rank = (key: string) => (order.includes(key) ? order.indexOf(key) : order.length);
  hidden.sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : a > b ? 1 : 0));

  const keysOf = (candidate: TemplateType) => new Set(TEMPLATES[candidate].map((field) => field.key));
  const holdingAll = TEMPLATE_TYPES.filter((candidate) => hidden.every((key) => keysOf(candidate).has(key)));
  const holdingAny = TEMPLATE_TYPES.filter((candidate) => hidden.some((key) => keysOf(candidate).has(key)));
  return {
    labels: hidden.map(labelOf),
    templates: holdingAll.length > 0 ? holdingAll : holdingAny,
    allInOne: holdingAll.length > 0,
  };
}

/** "Character", "Character or Item", "Character, Faction and Item" */
function joinNames(names: string[], word: 'or' | 'and'): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} ${word} ${names[names.length - 1]}`;
}

/**
 * A line for the note editor, such as "2 hidden fields from Character (location,
 * faction) — switch back to show them", or undefined if nothing is hidden.
 */
export function hiddenFieldsHint(template: TemplateType, fields: Record<string, FieldValue>): string | undefined {
  const hidden = hiddenFields(template, fields);
  if (!hidden) return undefined;
  const count = plural(hidden.labels.length, 'hidden field');
  const labels = hidden.labels.map((label) => label.toLowerCase()).join(', ');
  if (hidden.templates.length === 0) return `${count} (${labels}) that no template shows`;
  const templates = joinNames(
    hidden.templates.map((name) => TEMPLATE_LABELS[name]),
    hidden.allInOne ? 'or' : 'and',
  );
  const them = hidden.labels.length === 1 ? 'it' : 'them';
  const how = hidden.allInOne ? 'switch back' : 'switch templates';
  return `${count} from ${templates} (${labels}) — ${how} to show ${them}`;
}
