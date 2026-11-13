// Importing a folder of text notes (a vault from Obsidian or another notes app, or just files) as a new campaign.
//
// The result is a CampaignBackup, the same thing a backup .zip holds, so it is
// saved with importCampaign or written to a .zip (scripts/import-folder.ts).
// Images can become maps (see maps.ts), and images embedded in a note are
// shown in it; other attachments are not imported.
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
//   - Maps: images in a Maps folder or linked from a location note, in a tree
//     that follows the locations' parent locations, with a pin on each parent.
//   - Note images: an image embedded in a note (`![[portrait.png]]`) that
//     isn't a map is stored and shown there (`![](image:<id>)`), as is.
//
// This file runs the steps; each lives in its own file here: vaultFiles (which
// files are notes), vaultNotes (reading them, finding them by name),
// frontmatter, names (which folders, tags, and fields mean what), fields,
// detectTemplate, links, codeBlocks, convertNote (one note), and maps.
// readFolder reads a folder chosen in the browser.

import { newId as randomId, type Campaign, type StoredImage } from '../../db/schema';
import { isPictureType } from '../imageUrl';
import { convertNote, prepareNote } from './convertNote';
import { buildImageLookup, buildMapTree, listImages, pickImages, resolveImage, typedBlob } from './maps';
import type { VaultFile, VaultImportOptions, VaultImportReport, VaultImportResult } from './types';
import { configuredTemplateFolders, isNoteFile, skipReason, trimSlashes } from './vaultFiles';
import { buildLookup, readNote, type VaultNote } from './vaultNotes';

export type {
  ImportedMapReport,
  ImportedNoteReport,
  MapChoices,
  VaultFile,
  VaultImage,
  VaultImportOptions,
  VaultImportReport,
  VaultImportResult,
} from './types';
export { readVaultFolder, type FolderFile } from './readFolder';
export { childPinPositions } from './maps';
export { imageType, shouldReadVaultFile } from './vaultFiles';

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
    maps: [],
    attachments: 0,
  };

  const templateFolders = configuredTemplateFolders(files);
  const sorted = files
    .map((file) => ({ ...file, path: trimSlashes(file.path.replace(/\\/g, '/')) }))
    .filter((file) => isNoteFile(file.path) || /\.excalidraw\.md$/i.test(file.path))
    .sort((a, b) => a.path.localeCompare(b.path));

  const campaign: Campaign = { id: newId(), name: options.campaignName, favoriteNoteIds: [], recentNoteIds: [] };
  const vaultNotes: VaultNote[] = [];
  for (const file of sorted) {
    const reason = skipReason(file.path, templateFolders);
    if (reason) report.skipped.push({ path: file.path, reason });
    else vaultNotes.push(readNote(file, newId()));
  }

  // Templates first: which images become maps depends on which notes are locations.
  const lookup = buildLookup(vaultNotes);
  const prepared = vaultNotes.map((note) => prepareNote(note, options.templates?.[note.path]));
  const images = listImages(options.images ?? [], templateFolders);
  const imageLookup = buildImageLookup(images);
  const picks = pickImages(images, prepared, imageLookup, options.maps);
  const mapIds = new Map(
    images.filter((image) => picks.get(image.path)?.imported).map((image) => [image.path, newId()]),
  );
  const findMap = (target: string, from: VaultNote) => {
    const image = resolveImage(imageLookup, target, from);
    return image && mapIds.get(image.path);
  };

  // Images embedded in notes that aren't maps, by path: each is stored once, however many notes show it.
  const noteImageIds = new Map<string, string>();
  const findNoteImage = (target: string, from: VaultNote) => {
    const image = resolveImage(imageLookup, target, from);
    if (!image || mapIds.has(image.path) || !isPictureType(typedBlob(image).type)) return undefined;
    let id = noteImageIds.get(image.path);
    if (id === undefined) {
      id = newId();
      noteImageIds.set(image.path, id);
    }
    return id;
  };

  const notes = prepared.map((note) => convertNote(note, lookup, campaign.id, now, report, findMap, findNoteImage));
  const tree = buildMapTree({
    images,
    picks,
    mapIds,
    notes,
    choices: options.maps,
    campaignId: campaign.id,
    now,
    newId,
  });
  report.maps = tree.reports.map((map) =>
    !map.imported && noteImageIds.has(map.path) ? { ...map, reason: 'shown in a note' } : map,
  );
  const noteImages = images.flatMap((image): StoredImage[] => {
    const id = noteImageIds.get(image.path);
    return id === undefined ? [] : [{ id, blob: typedBlob(image) }];
  });

  return {
    backup: {
      exportedAt: new Date(now).toISOString(),
      campaign,
      notes,
      maps: tree.maps,
      pins: tree.pins,
      images: [...tree.images, ...noteImages],
    },
    report,
  };
}
