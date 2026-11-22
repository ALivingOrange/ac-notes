import { describe, expect, it } from 'vitest';
import { readCampaignBackup } from '../../db/backup';
import type { CampaignBackup } from '../../db/backup';
import { MAIN_IMAGE_FIELD_KEY, type Note } from '../../db/schema';
import { createSampleCampaign } from '../../sample/seed';
import { noteTags, withTags } from '../tags';
import { parseBody } from '../wikilinks';
import { campaignToMarkdown, type MarkdownFile } from './exportMarkdown';
import { safeFileName, uniqueFileNames } from './fileNames';
import { parseFrontmatter } from './frontmatter';
import { importVault } from './index';

describe('file names', () => {
  it('replaces characters a file name or link can’t hold', () => {
    expect(safeFileName('Who? A: B/C')).toBe('Who- A- B-C');
    expect(safeFileName('[Draft] #1')).toBe('-Draft- -1');
    expect(safeFileName('  ..  ')).toBe('Untitled');
  });

  it('numbers names that clash, ignoring case', () => {
    expect(uniqueFileNames(['Volo', 'volo', 'Volo', 'Mira'])).toEqual(['Volo', 'volo (2)', 'Volo (3)', 'Mira']);
  });
});

describe('frontmatter quoting', () => {
  it('reads back what the export writes', () => {
    const entries = parseFrontmatter('status: "say \\"hi\\" \\\\ now"\ntags:\n  - "a/b"\n  - "dark elves"');
    expect(entries).toEqual([
      { key: 'status', values: ['say "hi" \\ now'] },
      { key: 'tags', values: ['a/b', 'dark elves'] },
    ]);
  });
});

function note(overrides: Partial<Note> & Pick<Note, 'id' | 'title'>): Note {
  return {
    campaignId: 'c',
    aliases: [],
    template: 'blank',
    fields: {},
    body: '',
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

function backupOf(notes: Note[], extra: Partial<CampaignBackup> = {}): CampaignBackup {
  return {
    exportedAt: '',
    campaign: { id: 'c', name: 'C', favoriteNoteIds: [], recentNoteIds: [] },
    notes,
    maps: [],
    pins: [],
    images: [],
    ...extra,
  };
}

const text = (files: MarkdownFile[], path: string) => {
  const file = files.find((candidate) => candidate.path === path);
  if (typeof file?.data !== 'string') throw new Error(`No text file ${path}`);
  return file.data;
};

describe('campaignToMarkdown', () => {
  it('puts notes in a folder per template, with clashing names numbered oldest first', () => {
    const files = campaignToMarkdown(
      backupOf([
        note({ id: 'b', title: 'Volo', template: 'npc', createdAt: 2 }),
        note({ id: 'a', title: 'volo', template: 'location', createdAt: 1 }),
        note({ id: 'c', title: 'Stub' }),
      ]),
    );
    expect(files.map((file) => file.path).sort()).toEqual([
      'Characters/Volo (2).md',
      'Locations/volo.md',
      'Other notes/Stub.md',
    ]);
    // The renamed note keeps its title as an alias when imported again.
    expect(text(files, 'Characters/Volo (2).md')).toContain('title: "Volo"');
  });

  it('rewrites links, and says "Deleted note" for ones that point nowhere', () => {
    const files = campaignToMarkdown(
      backupOf([
        note({ id: 'a', title: 'A/B', body: '[[id:b]] [[id:b|the bard]] [[id:a]] [[id:gone]] [[map:gone]] [[Plain]]' }),
        note({ id: 'b', title: 'Bard' }),
      ]),
    );
    const body = text(files, 'Other notes/A-B.md');
    expect(body).toContain('[[Bard]] [[Bard|the bard]] [[A-B|A/B]] Deleted note Deleted map [[Plain]]');
    expect(parseBody(body.split('---\n')[2] ?? '').length).toBeGreaterThan(0);
  });

  it('writes tags, aliases, and fields as quoted frontmatter', () => {
    const mira = note({
      id: 'm',
      title: 'Mira',
      template: 'npc',
      aliases: ['The Red'],
      fields: withTags({ status: 'alive: "mostly"', location: { kind: 'note', id: 'm' } }, ['a/b', 'dark elves']),
    });
    const files = campaignToMarkdown(backupOf([mira]));
    expect(text(files, 'Characters/Mira.md')).toBe(
      [
        '---',
        'type: "npc"',
        'aliases:',
        '  - "The Red"',
        'tags:',
        '  - "a/b"',
        '  - "dark elves"',
        'Location: "[[Mira]]"',
        'Status: "alive: \\"mostly\\""',
        '---',
        '',
      ].join('\n'),
    );
  });
});

/** A campaign as the importer takes it: text files and images by path. */
function importFiles(files: MarkdownFile[]) {
  let count = 0;
  const textFiles = files.flatMap((file) =>
    typeof file.data === 'string' ? [{ path: file.path, text: file.data }] : [],
  );
  const images = files.flatMap((file) => (typeof file.data === 'string' ? [] : [{ path: file.path, blob: file.data }]));
  return importVault(textFiles, { campaignName: 'Again', now: 1000, newId: () => `new-${++count}`, images });
}

describe('round trip', () => {
  it('imports the sample campaign again with the same notes, fields, links, and maps', async () => {
    const campaign = await createSampleCampaign();
    const original = await readCampaignBackup(campaign.id);
    const again = importFiles(campaignToMarkdown(original)).backup;

    expect(again.notes).toHaveLength(original.notes.length);
    expect(again.maps).toHaveLength(original.maps.length);

    // Notes by title: the ids are new, so compare what they point at by the titles of the notes.
    const titleOf = (notes: Note[]) => new Map(notes.map((n) => [n.id, n.title]));
    const mapTitleOf = (backup: CampaignBackup) => new Map(backup.maps.map((m) => [m.id, m.title]));
    const describeNote = (n: Note, backup: CampaignBackup) => {
      const titles = titleOf(backup.notes);
      const mapTitles = mapTitleOf(backup);
      const fields = Object.fromEntries(
        Object.entries(n.fields).map(([key, value]) => [
          key,
          typeof value === 'string'
            ? value
            : `${value.kind}:${(value.kind === 'map' ? mapTitles : titles).get(value.id)}`,
        ]),
      );
      const body = n.body.replace(
        /\[\[(id|map):([^\]|]+)(\|[^\]]*)?\]\]/g,
        (_m, kind: string, id: string, display = '') =>
          `[[${kind}:${(kind === 'map' ? mapTitles : titles).get(id)}${display}]]`,
      );
      return { title: n.title, template: n.template, aliases: n.aliases, tags: noteTags(n), fields, body };
    };
    const sorted = (backup: CampaignBackup) =>
      backup.notes.map((n) => describeNote(n, backup)).sort((a, b) => a.title.localeCompare(b.title));
    expect(sorted(again)).toEqual(sorted(original));
  });

  it('keeps note pictures and main images, and does not turn them into maps', () => {
    const blob = new Blob(['png'], { type: 'image/png' });
    const imageId = '11111111-1111-4111-8111-111111111111';
    const place = note({
      id: 'p',
      title: 'Port',
      template: 'location',
      fields: { [MAIN_IMAGE_FIELD_KEY]: imageId },
      body: `A view: ![the quay](image:${imageId})`,
    });
    const files = campaignToMarkdown(backupOf([place], { images: [{ id: imageId, blob }] }));
    expect(files.map((file) => file.path)).toContain(`Note images/${imageId}.png`);
    expect(text(files, 'Locations/Port.md')).toContain(`![the quay](<../Note images/${imageId}.png>)`);

    const again = importFiles(files).backup;
    expect(again.maps).toHaveLength(0);
    const port = again.notes[0];
    expect(port?.fields[MAIN_IMAGE_FIELD_KEY]).toBe(again.images[0]?.id);
    expect(port?.body).toBe(`A view: ![the quay](image:${again.images[0]?.id})`);
    expect(again.images).toHaveLength(1);
  });

  it('keeps a session number, even when the title has none', () => {
    const session = note({
      id: 's',
      title: 'The Heist',
      template: 'session',
      fields: { sessionNumber: '7', date: 'May' },
    });
    const files = campaignToMarkdown(backupOf([session]));
    expect(text(files, 'Sessions/The Heist.md')).toContain('Session number: "7"');
    expect(importFiles(files).backup.notes[0]?.fields).toEqual({ sessionNumber: '7', date: 'May' });
  });
});
