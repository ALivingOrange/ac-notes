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

export interface VaultImportReport {
  notes: ImportedNoteReport[];
  /** Markdown files that were left out, and why. */
  skipped: { path: string; reason: string }[];
  /** Links that now point at an imported note. */
  resolvedLinks: number;
  /** Targets of links that matched no note, with how many times each was linked. */
  brokenLinks: Map<string, number>;
  /** Embedded or linked images and other files, which aren't imported. */
  attachments: number;
}

export interface VaultImportResult {
  backup: CampaignBackup;
  report: VaultImportReport;
}
