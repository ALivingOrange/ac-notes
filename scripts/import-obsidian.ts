// Turns an Obsidian vault into a campaign backup .zip, which the app imports
// on the Campaigns & backups page. Prints what it did with each note and image.
//
//   npm run import-obsidian -- <vault folder> [--out file.zip] [--name "Campaign name"]
//
// The importer lives in src/ (it is written for the browser), so it is loaded
// through Vite, which resolves src's extensionless imports.

import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { basename, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { runnerImport } from 'vite';
import type * as ObsidianImport from '../src/lib/obsidianImport/index.ts';
import type * as Backup from '../src/db/backup.ts';

const projectRoot = resolve(import.meta.dirname, '..');

async function load<T>(path: string): Promise<T> {
  const { module } = await runnerImport<T>(join(projectRoot, path), {
    configFile: false,
    root: projectRoot,
    logLevel: 'error',
  });
  return module;
}

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { out: { type: 'string' }, name: { type: 'string' } },
});
const vault = positionals[0];
if (!vault) {
  console.error('Usage: npm run import-obsidian -- <vault folder> [--out file.zip] [--name "Campaign name"]');
  process.exit(1);
}

const { imageType, importVault, shouldReadVaultFile } = await load<typeof ObsidianImport>(
  'src/lib/obsidianImport/index.ts',
);
const { backupFileName, backupToZip } = await load<typeof Backup>('src/db/backup.ts');

const vaultRoot = resolve(vault);
const campaignName = values.name ?? basename(vaultRoot);
const files: ObsidianImport.VaultFile[] = [];
const images: ObsidianImport.VaultImage[] = [];
const otherFiles: string[] = [];
for (const entry of await readdir(vaultRoot, { recursive: true, withFileTypes: true })) {
  if (!entry.isFile()) continue;
  const fullPath = join(entry.parentPath, entry.name);
  const path = relative(vaultRoot, fullPath).split(sep).join('/');
  if (shouldReadVaultFile(path)) {
    files.push({ path, text: await readFile(fullPath, 'utf8'), modifiedAt: (await stat(fullPath)).mtimeMs });
  } else if (imageType(path)) {
    images.push({ path, blob: new Blob([await readFile(fullPath)]), modifiedAt: (await stat(fullPath)).mtimeMs });
  } else if (!path.split('/').some((part) => part.startsWith('.'))) {
    otherFiles.push(path);
  }
}

const { backup, report } = importVault(files, { campaignName, images });
const outPath = resolve(values.out ?? backupFileName(campaignName, new Date()));
await writeFile(outPath, await backupToZip(backup));

// ---------------------------------------------------------------------------
// Summary
// ---------------------------------------------------------------------------

const byTemplate = new Map<string, number>();
for (const note of report.notes) byTemplate.set(note.template, (byTemplate.get(note.template) ?? 0) + 1);
const placed = report.notes.filter((note) => note.template !== 'blank').length;

console.log(`\nNotes (${report.notes.length}):`);
for (const note of [...report.notes].sort(
  (a, b) => a.template.localeCompare(b.template) || a.path.localeCompare(b.path),
)) {
  const fields = note.fields.length > 0 ? `  [${note.fields.join(', ')}]` : '';
  console.log(`  ${note.template.padEnd(8)} ${note.path}  (${note.reason})${fields}`);
}

if (report.skipped.length > 0) {
  console.log(`\nSkipped markdown files (${report.skipped.length}):`);
  for (const skipped of report.skipped) console.log(`  ${skipped.path}  (${skipped.reason})`);
}
if (otherFiles.length > 0) {
  console.log(`\nOther files, not imported (${otherFiles.length}):`);
  for (const path of otherFiles.sort()) console.log(`  ${path}`);
}
if (report.maps.length > 0) {
  const imported = new Set(report.maps.filter((map) => map.imported).map((map) => map.path));
  const printTree = (parent: string | undefined, depth: number) => {
    for (const map of report.maps.filter((m) => m.imported && m.parentPath === parent)) {
      const locations = map.locations.length > 0 ? `  [region map of ${map.locations.join(', ')}]` : '';
      console.log(`  ${'  '.repeat(depth)}${map.title}  (${map.path}; ${map.reason})${locations}`);
      printTree(map.path, depth + 1);
    }
  };
  console.log(`\nMaps (${imported.size}; each is pinned on the map above it):`);
  printTree(undefined, 0);
  const left = report.maps.filter((map) => !map.imported);
  if (left.length > 0) {
    console.log(`\nImages not imported as maps (${left.length}):`);
    for (const map of left) console.log(`  ${map.path}`);
  }
}
if (report.brokenLinks.size > 0) {
  const broken = [...report.brokenLinks].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  console.log(`\nLinks to notes that don't exist (${broken.length}; clicking one in the app creates it):`);
  for (const [title, count] of broken) console.log(`  ${title}${count > 1 ? ` (${count}×)` : ''}`);
}

console.log('\nSummary:');
console.log(
  `  ${report.notes.length} notes: ${[...byTemplate].map(([template, count]) => `${count} ${template}`).join(', ')}`,
);
console.log(
  `  ${placed} of ${report.notes.length} got a template (${Math.round((placed / Math.max(report.notes.length, 1)) * 100)}%)`,
);
console.log(`  ${backup.maps.length} maps, ${backup.pins.length} pins`);
console.log(
  `  ${report.resolvedLinks} links in note text resolved, ${[...report.brokenLinks.values()].reduce((a, b) => a + b, 0)} broken, ${report.attachments} attachments left out`,
);
console.log(`\nWrote ${outPath}`);
console.log('Import it in the app: Campaigns & backups → Import from .zip…');
