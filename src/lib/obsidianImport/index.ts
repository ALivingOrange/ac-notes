// Importing an Obsidian vault (a folder of markdown notes) as a new campaign.
//
// The result is a CampaignBackup, the same thing a backup .zip holds, so it is
// saved with importCampaign or written to a .zip (scripts/import-obsidian.ts).
// Maps, images, and other attachments are not imported.
//
// Vaults are organized in many different ways, so the importer applies a fixed
// list of rules and makes every note it can't place a `blank` note (they show
// up under "Needs a template"). The same files always give the same notes
// (invariant 5). In order:
//   - Template: the note's `type:` property, then its tags, then its folders
//     (closest first), then its file name, then which fields it has.
//   - Fields: frontmatter properties and `Key:: value`, `**Key:** value`,
//     `| Key | value |`, or `Key: value` lines, matched by name. A line that
//     became a field is removed from the body; everything else is kept.
//   - Links: [[wikilinks]] and [text](Note.md) links to notes in the vault
//     become id links. Links to missing notes stay as [[Title]] (broken).
//
// This file runs the steps; each lives in its own file here: vaultFiles (which
// files are notes), vaultNotes (reading them, finding them by name),
// frontmatter, names (which folders, tags, and fields mean what), fields,
// detectTemplate, links, codeBlocks, and convertNote (one note). readFolder
// reads a folder chosen in the browser.

import { newId as randomId, type Campaign } from '../../db/schema';
import { convertNote } from './convertNote';
import type { VaultFile, VaultImportOptions, VaultImportReport, VaultImportResult } from './types';
import { configuredTemplateFolders, isMarkdown, skipReason, trimSlashes } from './vaultFiles';
import { buildLookup, readNote, type VaultNote } from './vaultNotes';

export type { ImportedNoteReport, VaultFile, VaultImportOptions, VaultImportReport, VaultImportResult } from './types';
export { readVaultFolder, type FolderFile } from './readFolder';
export { shouldReadVaultFile } from './vaultFiles';

/**
 * Turns a vault into a new campaign. `files` should hold every file for which
 * `shouldReadVaultFile` is true; anything else is ignored.
 */
export function importVault(files: readonly VaultFile[], options: VaultImportOptions): VaultImportResult {
  const newId = options.newId ?? randomId;
  const now = options.now ?? Date.now();
  const report: VaultImportReport = {
    notes: [],
    skipped: [],
    resolvedLinks: 0,
    brokenLinks: new Map(),
    attachments: 0,
  };

  const templateFolders = configuredTemplateFolders(files);
  const sorted = files
    .map((file) => ({ ...file, path: trimSlashes(file.path.replace(/\\/g, '/')) }))
    .filter((file) => isMarkdown(file.path) || /\.excalidraw\.md$/i.test(file.path))
    .sort((a, b) => a.path.localeCompare(b.path));

  const campaign: Campaign = { id: newId(), name: options.campaignName, favoriteNoteIds: [], recentNoteIds: [] };
  const vaultNotes: VaultNote[] = [];
  for (const file of sorted) {
    const reason = skipReason(file.path, templateFolders);
    if (reason) report.skipped.push({ path: file.path, reason });
    else vaultNotes.push(readNote(file, newId()));
  }

  const lookup = buildLookup(vaultNotes);
  const notes = vaultNotes.map((note) =>
    convertNote(note, lookup, campaign.id, now, report, options.templates?.[note.path]),
  );

  return {
    backup: { exportedAt: new Date(now).toISOString(), campaign, notes, maps: [], pins: [], images: [] },
    report,
  };
}
