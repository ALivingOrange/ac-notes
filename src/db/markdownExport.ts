// Exporting a campaign as Markdown files in a .zip (see lib/folderImport/exportMarkdown.ts).
// The wire is only a zip of folders, so it opens in any notes app, and the
// importer reads it back.

import { strToU8, zipSync, type Zippable } from 'fflate';
import { campaignToMarkdown } from '../lib/folderImport/exportMarkdown';
import { readCampaignBackup } from './backup';

/** Pictures are compressed already, so they are stored as they are; text and SVG are deflated. */
function zipLevel(path: string): 0 | 6 {
  return /\.(?:md|svg)$/i.test(path) ? 6 : 0;
}

/** The whole campaign as the bytes of a .zip of Markdown files. */
export async function exportCampaignMarkdown(campaignId: string): Promise<Uint8Array<ArrayBuffer>> {
  const backup = await readCampaignBackup(campaignId);
  const zippable: Zippable = {};
  for (const file of campaignToMarkdown(backup)) {
    const bytes = typeof file.data === 'string' ? strToU8(file.data) : new Uint8Array(await file.data.arrayBuffer());
    zippable[file.path] = [bytes, { level: zipLevel(file.path) }];
  }
  return zipSync(zippable);
}

/** "Curse of Strahd" → "Curse of Strahd markdown.zip" (characters a file name can't have are replaced). */
export function markdownFileName(campaignName: string): string {
  const name = campaignName.replace(/[\\/:*?"<>|\p{Cc}]/gu, '-').trim();
  return `${name === '' ? 'Campaign' : name} markdown.zip`;
}
