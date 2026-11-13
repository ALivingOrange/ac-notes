// Picking a template, by fixed rules in a fixed order.

import type { TemplateType } from '../../db/schema';
import type { FieldCandidate } from './fields';
import { SIGNATURE_FIELDS, templateForName, TYPE_KEYS, type DetectableTemplate } from './names';
import { frontmatterValues, type VaultNote } from './vaultNotes';

export interface Detection {
  template: TemplateType;
  reason: string;
}

const SESSION_FILE_NAME = /^(?:session|sess|episode|ep)\b\.?\s*#?\d*|^\d{4}-\d{2}-\d{2}$/i;

export function detectTemplate(
  note: VaultNote,
  tags: readonly string[],
  candidates: readonly FieldCandidate[],
): Detection {
  for (const value of frontmatterValues(note.frontmatter, TYPE_KEYS)) {
    if (value.trim().toLowerCase() === 'blank') return { template: 'blank', reason: `property "${value}"` };
    const template = templateForName(value);
    if (template) return { template, reason: `property "${value}"` };
    if (template === null) return { template: 'blank', reason: `property "${value}" isn’t a template` };
  }

  for (const tag of tags) {
    for (const part of tag.split('/')) {
      const template = templateForName(part);
      if (template) return { template, reason: `tag #${tag}` };
    }
  }

  for (const folder of [...note.folders].reverse()) {
    const template = templateForName(folder);
    if (template) return { template, reason: `folder "${folder}"` };
    if (template === null) return { template: 'blank', reason: `folder "${folder}" isn’t a template` };
  }

  if (SESSION_FILE_NAME.test(note.title)) return { template: 'session', reason: 'file name' };

  const keys = new Set(candidates.map((candidate) => candidate.key));
  const scores = (Object.keys(SIGNATURE_FIELDS) as DetectableTemplate[])
    .map((template) => ({ template, fields: SIGNATURE_FIELDS[template].filter((key) => keys.has(key)) }))
    .filter((score) => score.fields.length > 0)
    .sort((a, b) => b.fields.length - a.fields.length);
  const [best, runnerUp] = scores;
  if (best && best.fields.length !== runnerUp?.fields.length) {
    return { template: best.template, reason: `fields ${best.fields.join(', ')}` };
  }

  return { template: 'blank', reason: scores.length > 1 ? 'fields fit several templates' : 'nothing matched' };
}
