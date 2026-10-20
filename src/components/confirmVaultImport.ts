import { TEMPLATE_LABELS, TEMPLATE_TYPES } from '../db/schema';
import { plural } from '../lib/format';
import type { VaultImportResult } from '../lib/obsidianImport';

/** Shows what importing an Obsidian vault will make, and asks before doing it. */
export function confirmVaultImport({ backup, report }: VaultImportResult): boolean {
  const counts = TEMPLATE_TYPES.map(
    (template) => [template, report.notes.filter((note) => note.template === template).length] as const,
  ).filter(([, count]) => count > 0);
  const blank = counts.find(([template]) => template === 'blank')?.[1] ?? 0;
  const brokenLinks = [...report.brokenLinks.values()].reduce((total, count) => total + count, 0);

  const lines = [
    `Import “${backup.campaign.name}” as a new campaign?`,
    '',
    `${plural(backup.notes.length, 'note')}: ${counts.map(([template, count]) => `${count} ${TEMPLATE_LABELS[template]}`).join(', ')}.`,
  ];
  if (blank > 0) lines.push('Notes without a template are listed under “Needs a template”.');
  if (brokenLinks > 0) {
    lines.push(`${plural(brokenLinks, 'link')} point to notes that don’t exist yet. Clicking one creates the note.`);
  }
  if (report.skipped.length > 0) lines.push(`${plural(report.skipped.length, 'file')} in template or hidden folders left out.`);
  lines.push('Maps, images, and other attachments aren’t imported.');
  return window.confirm(lines.join('\n'));
}
