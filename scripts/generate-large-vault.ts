// Writes a large, made-up Obsidian vault for performance checks: thousands of
// notes with wikilinks, fields, and aliases, plus a few hundred map images.
// The same arguments always write the same vault.
//
//   node scripts/generate-large-vault.ts <folder> [--notes 3000] [--maps 200]
//   npm run import-obsidian -- <folder> --out large.zip
//
// Then import large.zip on Campaigns & backups. Not part of the app.

import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { notes: { type: 'string', default: '3000' }, maps: { type: 'string', default: '200' } },
});
const folder = positionals[0];
if (!folder) {
  console.error('Usage: node scripts/generate-large-vault.ts <folder> [--notes 3000] [--maps 200]');
  process.exit(1);
}
const noteCount = Number(values.notes);
const mapCount = Number(values.maps);

// A small deterministic random number generator (mulberry32), so runs match.
let seed = 4800;
function random(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = seed;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function pick<T>(items: readonly T[]): T {
  return items[Math.floor(random() * items.length)]!;
}

const SYLLABLES = [
  'ar',
  'bel',
  'cor',
  'dun',
  'el',
  'fen',
  'gar',
  'hal',
  'is',
  'jor',
  'kel',
  'lor',
  'mor',
  'nim',
  'or',
  'pel',
  'quin',
  'ros',
  'sar',
  'tor',
  'ul',
  'val',
  'wen',
  'yr',
  'zan',
];
const WORDS =
  'the old road winds past a ruined tower where travelers once paid the toll to a silent keeper and now only crows remain watching the river bend toward the sea'.split(
    ' ',
  );

function name(index: number): string {
  // Unique: the index is spelled out in syllables.
  let n = index + 1;
  let text = '';
  while (n > 0) {
    text += SYLLABLES[n % SYLLABLES.length];
    n = Math.floor(n / SYLLABLES.length);
  }
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function sentence(): string {
  const length = 8 + Math.floor(random() * 12);
  const words = Array.from({ length }, () => pick(WORDS));
  return words.join(' ') + '.';
}

type Kind = 'npc' | 'location' | 'faction' | 'item' | 'session' | 'lore';
const FOLDERS: Record<Kind, string> = {
  npc: 'NPCs',
  location: 'Locations',
  faction: 'Factions',
  item: 'Items',
  session: 'Sessions',
  lore: 'Lore',
};
const SHARES: [Kind, number][] = [
  ['npc', 0.45],
  ['location', 0.2],
  ['faction', 0.05],
  ['item', 0.15],
  ['session', 0.05],
  ['lore', 0.1],
];

interface VaultNote {
  kind: Kind;
  title: string;
}
const notes: VaultNote[] = [];
for (let i = 0; i < noteCount; i++) {
  let roll = random();
  let kind: Kind = 'lore';
  for (const [k, share] of SHARES) {
    if (roll < share) {
      kind = k;
      break;
    }
    roll -= share;
  }
  const title = kind === 'session' ? `Session ${i + 1}` : `${name(i)} ${kind === 'location' ? 'Keep' : ''}`.trim();
  notes.push({ kind, title });
}
const byKind = (kind: Kind) => notes.filter((note) => note.kind === kind);
const locations = byKind('location');
const factions = byKind('faction');
const npcs = byKind('npc');

const root = resolve(folder);
for (const sub of [...Object.values(FOLDERS), 'Maps']) await mkdir(join(root, sub), { recursive: true });

// Maps: small SVGs; the first locations use them as their region map.
const mapNames: string[] = [];
for (let i = 0; i < mapCount; i++) {
  const file = `Map ${name(i)}.svg`;
  mapNames.push(file);
  const hue = Math.floor(random() * 360);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="800" height="600" fill="hsl(${hue} 40% 60%)"/><text x="40" y="80" font-size="48">${name(i)}</text></svg>`;
  await writeFile(join(root, 'Maps', file), svg);
}

for (const [index, note] of notes.entries()) {
  const lines: string[] = ['---', `aliases: [${name(index + noteCount).toLowerCase()}]`, '---'];
  const link = (target: VaultNote | undefined) => (target ? `[[${target.title}]]` : '');
  if (note.kind === 'npc') {
    lines.push(`Location:: ${link(pick(locations))}`, `Faction:: ${link(pick(factions))}`, `Status:: alive`);
  } else if (note.kind === 'location') {
    const position = locations.indexOf(note);
    if (position > 0) lines.push(`Parent location:: ${link(locations[Math.floor(position / 4)])}`);
    if (position < mapNames.length) lines.push(`Region map:: [[${mapNames[position]}]]`);
  } else if (note.kind === 'faction') {
    lines.push(`Headquarters:: ${link(pick(locations))}`, `Leader:: ${link(pick(npcs))}`);
  } else if (note.kind === 'item') {
    lines.push(`Owner:: ${link(pick(npcs))}`, `Location:: ${link(pick(locations))}`);
  } else if (note.kind === 'session') {
    lines.push(`Date:: 2026-01-${String((index % 28) + 1).padStart(2, '0')}`);
  }
  lines.push('');
  // A body of a few paragraphs (session logs are long), with links to other notes.
  const paragraphs = note.kind === 'session' ? 40 : 4;
  for (let paragraph = 0; paragraph < paragraphs; paragraph++) {
    const parts = [sentence(), `See ${link(pick(notes))} and ${link(pick(notes))}.`, sentence(), sentence()];
    lines.push(parts.join(' '), '');
  }
  const fileName = note.title.replace(/[\\/:*?"<>|]/g, '');
  await writeFile(join(root, FOLDERS[note.kind], `${fileName}.md`), lines.join('\n'));
}

console.log(`Wrote ${notes.length} notes and ${mapNames.length} maps to ${root}`);
