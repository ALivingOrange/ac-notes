// What the Obsidian importer takes and gives back.

import type { CampaignBackup } from '../../db/backup';
import type { TemplateType } from '../../db/schema';

/** One file from the vault. */
export interface VaultFile {
  /** Relative to the vault folder, with `/` separators, e.g. "NPCs/Mira.md". */
  path: string;
  text: string;
  /** Epoch milliseconds. Used as the note's created and updated time. */
  modifiedAt?: number;
}

/** An image file from the vault. Images can become maps. */
export interface VaultImage {
  /** Relative to the vault folder, like `VaultFile.path`. */
  path: string;
  blob: Blob;
  /** Epoch milliseconds. Used as the map's created and updated time. */
  modifiedAt?: number;
}

/** Changes made by hand on the maps page of the import dialog. */
export interface MapChoices {
  /** Images ticked or unticked by hand, by path. They replace what the rules picked. */
  included?: Readonly<Record<string, boolean>>;
  /** Parent maps chosen by hand: image path → the parent's image path, or '' for the top level. */
  parents?: Readonly<Record<string, string>>;
}

export interface VaultImportOptions {
  campaignName: string;
  /** Time stamp for notes whose file has no `modifiedAt`. */
  now?: number;
  /** Tests pass a counter so ids are predictable. */
  newId?: () => string;
  /**
   * Templates chosen by hand, by file path (as in the report). They replace
   * the template the rules would pick, and fields are read for that template.
   */
  templates?: Readonly<Record<string, TemplateType>>;
  /** The vault's images, offered as maps. */
  images?: readonly VaultImage[];
  maps?: MapChoices;
}

/** What happened to one note, for the import summary. */
export interface ImportedNoteReport {
  path: string;
  title: string;
  template: TemplateType;
  /** Which rule picked the template, e.g. `folder "NPCs"`. */
  reason: string;
  /** Labels of the template fields that were filled in. */
  fields: string[];
}

/** What happened to one image, for the maps page of the import dialog. */
export interface ImportedMapReport {
  path: string;
  title: string;
  imported: boolean;
  /** Why the rules pick it as a map, e.g. `folder "Maps"`, or why they don't. */
  reason: string;
  /** Image path of the map it zooms out to. Unset at the top level and when not imported. */
  parentPath?: string;
  /** Titles of the location notes it became the region map of. */
  locations: string[];
}

export interface VaultImportReport {
  notes: ImportedNoteReport[];
  /** Markdown files that were left out, and why. */
  skipped: { path: string; reason: string }[];
  /** Links that now point at an imported note. */
  resolvedLinks: number;
  /** Targets of links that matched no note, with how many times each was linked. */
  brokenLinks: Map<string, number>;
  /** Every image in the vault (outside hidden and template folders), by path. */
  maps: ImportedMapReport[];
  /** Embedded or linked images and other files that weren't imported. */
  attachments: number;
}

export interface VaultImportResult {
  backup: CampaignBackup;
  report: VaultImportReport;
}
