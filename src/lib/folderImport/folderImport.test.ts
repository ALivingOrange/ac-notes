import { describe, expect, it } from 'vitest';
import { backupFromZip, backupToZip, importCampaign } from '../../db/backup';
import { db } from '../../db/database';
import { MAIN_IMAGE_FIELD_KEY, type Note, type TemplateType } from '../../db/schema';
import { noteTags } from '../tags';
import {
  childPinPositions,
  importVault,
  readVaultFolder,
  shouldReadVaultFile,
  type FolderFile,
  type MapChoices,
  type VaultFile,
} from './index';

/** Ids are "id-1", "id-2", ... in the order they are made (the campaign first, then notes by path). */
function run(files: Record<string, string>, templates?: Record<string, TemplateType>) {
  let count = 0;
  const vaultFiles: VaultFile[] = Object.entries(files).map(([path, text]) => ({ path, text }));
  return importVault(vaultFiles, { campaignName: 'Vault', now: 1000, newId: () => `id-${++count}`, templates });
}

function note(notes: Note[], title: string): Note {
  const found = notes.find((candidate) => candidate.title === title);
  if (!found) throw new Error(`No note titled ${title}`);
  return found;
}

describe('shouldReadVaultFile', () => {
  it('reads notes and the templates-folder settings, nothing else', () => {
    expect(shouldReadVaultFile('NPCs/Mira.md')).toBe(true);
    expect(shouldReadVaultFile('.obsidian/templates.json')).toBe(true);
    expect(shouldReadVaultFile('.obsidian/plugins/templater-obsidian/data.json')).toBe(true);
    expect(shouldReadVaultFile('.obsidian/app.json')).toBe(false);
    expect(shouldReadVaultFile('Maps/world.png')).toBe(false);
    expect(shouldReadVaultFile('Drawing.excalidraw.md')).toBe(false);
  });
});

describe('readVaultFolder', () => {
  function folderFile(webkitRelativePath: string, text: string): FolderFile {
    return Object.assign(new Blob([text]), { webkitRelativePath, lastModified: 5 });
  }

  it('names the vault after the chosen folder, reads the files the importer needs, and keeps images', async () => {
    const image = folderFile('My World/Maps/world.png', 'not text');
    const vault = await readVaultFolder([
      folderFile('My World/NPCs/Mira.md', 'hi'),
      image,
      folderFile('My World/notes.pdf', 'pdf'),
      folderFile('My World/.obsidian/templates.json', '{}'),
    ]);
    expect(vault).toEqual({
      name: 'My World',
      files: [
        { path: 'NPCs/Mira.md', text: 'hi', modifiedAt: 5 },
        { path: '.obsidian/templates.json', text: '{}', modifiedAt: 5 },
      ],
      images: [{ path: 'Maps/world.png', blob: image, modifiedAt: 5 }],
    });
  });
});

describe('importVault: which files become notes', () => {
  it('skips hidden folders and template folders (default name or configured)', () => {
    const { backup, report } = run({
      'Mira.md': 'hi',
      '.trash/Old.md': 'gone',
      'Templates/NPC.md': '{{title}}',
      'Meta/Blueprints/Town.md': 'template',
      '.obsidian/templates.json': '{"folder": "Meta/Blueprints"}',
    });
    expect(backup.notes.map((n) => n.title)).toEqual(['Mira']);
    expect(report.skipped).toEqual([
      { path: '.trash/Old.md', reason: 'hidden folder' },
      { path: 'Meta/Blueprints/Town.md', reason: 'templates folder' },
      { path: 'Templates/NPC.md', reason: 'templates folder' },
    ]);
  });

  it('imports empty files as blank notes, since other notes link to them', () => {
    const { backup } = run({ 'Unity.md': '' });
    expect(backup.notes).toEqual([
      {
        id: 'id-2',
        campaignId: 'id-1',
        title: 'Unity',
        aliases: [],
        template: 'blank',
        fields: {},
        body: '',
        createdAt: 1000,
        updatedAt: 1000,
      },
    ]);
  });

  it('gives the same structure for the same files, whatever order they come in', () => {
    const files = { 'B.md': '[[A]]', 'A.md': '#npc\n[[B]]' };
    const reversed = { 'A.md': '#npc\n[[B]]', 'B.md': '[[A]]' };
    expect(run(files).backup).toEqual(run(reversed).backup);
  });
});

describe('importVault: templates', () => {
  it('uses the type property first, then tags, then the closest folder, then the file name', () => {
    const { backup, report } = run({
      'Places/Mira.md': '---\ntype: NPC\n---\n',
      'Places/Guild.md': '---\ntags: [faction, important]\n---\n',
      'Places/Sword.md': 'A fine blade. #item/magic',
      'World/02 Locations/Waterdeep.md': '',
      'Characters/Allies/Volo.md': '',
      'Session 12.md': '',
      '2026-10-03.md': '',
      'Musings.md': '',
    });
    const templates = Object.fromEntries(report.notes.map((n) => [n.title, [n.template, n.reason]]));
    expect(templates).toEqual({
      Mira: ['npc', 'property "NPC"'],
      Guild: ['faction', 'tag #faction'],
      Sword: ['item', 'tag #item/magic'],
      Waterdeep: ['location', 'folder "02 Locations"'],
      Volo: ['npc', 'folder "Allies"'],
      'Session 12': ['session', 'file name'],
      '2026-10-03': ['session', 'file name'],
      Musings: ['blank', 'nothing matched'],
    });
    // The type property was used, so it isn't repeated in the body.
    expect(note(backup.notes, 'Mira').body).toBe('');
    expect(note(backup.notes, '2026-10-03').fields).toEqual({ date: '2026-10-03' });
  });

  it('stops at a folder that names a non-template kind of note', () => {
    const { report } = run({ 'NPCs/Bestiary/Goblin.md': '', 'Bestiary/Villains/Strahd.md': '' });
    expect(report.notes.map((n) => [n.title, n.template, n.reason])).toEqual([
      ['Strahd', 'npc', 'folder "Villains"'],
      ['Goblin', 'blank', 'folder "Bestiary" isn’t a template'],
    ]);
  });

  it('files history, religion, and other lore under the lore template', () => {
    const { report } = run({
      'World/History/The Sundering.md': '',
      'Pantheon.md': '---\ntype: religion\n---\n',
      'NPCs/Gods/Selûne.md': '',
    });
    expect(report.notes.map((n) => [n.title, n.template, n.reason])).toEqual([
      ['Selûne', 'lore', 'folder "Gods"'],
      ['Pantheon', 'lore', 'property "religion"'],
      ['The Sundering', 'lore', 'folder "History"'],
    ]);
  });

  it('picks a template from telling field names when nothing else matched', () => {
    const { report } = run({
      'Mira.md': '**Race:** Human\n**Class:** Rogue',
      'Sword.md': 'Rarity:: rare',
      'Mixed.md': 'Race: elf\nRarity: rare',
    });
    expect(report.notes.map((n) => [n.title, n.template, n.reason])).toEqual([
      ['Mira', 'npc', 'fields race, class'],
      ['Mixed', 'blank', 'fields fit several templates'],
      ['Sword', 'item', 'fields rarity'],
    ]);
  });

  it('uses a template chosen by hand, and reads the fields for that template', () => {
    const files = {
      'Waterdeep.md': '',
      'NPCs/Mira.md': '**Race:** Human\n**Headquarters:** Waterdeep\n**Location:** Waterdeep',
    };
    const detected = run(files);
    expect(note(detected.backup.notes, 'Mira').template).toBe('npc');
    expect(note(detected.backup.notes, 'Mira').body).toBe('**Race:** Human\n**Headquarters:** Waterdeep');

    const { backup, report } = run(files, { 'NPCs/Mira.md': 'faction', 'Waterdeep.md': 'blank' });
    const mira = note(backup.notes, 'Mira');
    expect(mira.template).toBe('faction');
    expect(mira.fields).toEqual({ headquarters: { kind: 'note', id: note(backup.notes, 'Waterdeep').id } });
    expect(mira.body).toBe('**Race:** Human\n**Location:** Waterdeep');
    expect(report.notes.map((n) => [n.title, n.template, n.reason])).toEqual([
      ['Mira', 'faction', 'chosen on import'],
      ['Waterdeep', 'blank', 'chosen on import'],
    ]);
  });

  it('ignores tags inside code and headings', () => {
    const { report } = run({ 'Notes.md': '# Npc ideas\n`#npc`\n```\n#location\n```' });
    expect(report.notes[0]?.template).toBe('blank');
  });
});

describe('importVault: fields', () => {
  it('fills link fields from frontmatter, removing what it used and keeping the rest', () => {
    const { backup } = run({
      'Waterdeep.md': '',
      'Zhentarim.md': '',
      'NPCs/Mira.md': [
        '---',
        'aliases:',
        '  - The Red',
        'location: "[[Waterdeep]]"',
        'faction: Zhentarim',
        'status: alive',
        'age: 34',
        'tags: [npc, rogue]',
        'cssclasses: wide',
        '---',
        'Body.',
      ].join('\n'),
    });
    const mira = note(backup.notes, 'Mira');
    expect(mira.aliases).toEqual(['The Red']);
    expect(mira.fields).toEqual({
      location: { kind: 'note', id: note(backup.notes, 'Waterdeep').id },
      faction: { kind: 'note', id: note(backup.notes, 'Zhentarim').id },
      status: 'alive',
      tags: '["npc","rogue"]',
    });
    expect(mira.body).toBe('**age:** 34\n\nBody.');
  });

  it('reads Dataview, bold, table, and plain field lines', () => {
    const { backup } = run({
      'Waterdeep.md': '',
      'Neverwinter.md': '',
      'Factions/Harpers.md': 'leader:: [[Mira]]\n**Headquarters:** [[Waterdeep]]\nSecretive.',
      'Factions/Lords.md': '| Field | Value |\n|---|---|\n| HQ | [Neverwinter](Neverwinter.md) |',
      'Items/Sword.md': '- Owner: Mira\n- Location: [[Waterdeep]], in a vault',
      'NPCs/Mira.md': '',
    });
    const id = (title: string) => note(backup.notes, title).id;

    const harpers = note(backup.notes, 'Harpers');
    expect(harpers.fields).toEqual({
      leader: { kind: 'note', id: id('Mira') },
      headquarters: { kind: 'note', id: id('Waterdeep') },
    });
    expect(harpers.body).toBe('Secretive.');

    // The table's only row became a field, so its header goes too.
    expect(note(backup.notes, 'Lords')).toMatchObject({
      fields: { headquarters: { kind: 'note', id: id('Neverwinter') } },
      body: '',
    });

    // A line with more than the link on it fills the field but stays in the body.
    const sword = note(backup.notes, 'Sword');
    expect(sword.fields).toEqual({
      owner: { kind: 'note', id: id('Mira') },
      location: { kind: 'note', id: id('Waterdeep') },
    });
    expect(sword.body).toBe(`- Location: [[id:${id('Waterdeep')}]], in a vault`);
  });

  it('leaves a field line in the body when its link goes nowhere', () => {
    const { backup } = run({ 'NPCs/Mira.md': 'Location: [[Atlantis]]' });
    expect(note(backup.notes, 'Mira')).toMatchObject({ fields: {}, body: 'Location: [[Atlantis]]' });
  });

  it('ignores field lines in code blocks', () => {
    const { backup } = run({ 'NPCs/Mira.md': '```\nstatus: dead\n```' });
    expect(note(backup.notes, 'Mira').fields).toEqual({});
  });
});

describe('importVault: links', () => {
  // Sorted by path, these get ids id-2 to id-6 (id-1 is the campaign).
  const files = {
    'Lore/Star Elves.md': '---\naliases: [Elves of the Stars]\n---\n',
    'Mira.md': '',
    'Other/Star Elves.md': 'A second note with the same name, further from the root.',
    'Places/Akhra Island.md': '',
    'Rules/Multisaves.md': '',
  };
  const [loreElves, otherElves, island, saves] = ['id-2', 'id-4', 'id-5', 'id-6'];

  /** Mira's body after import, when it was `body`. */
  function convert(body: string) {
    const { backup, report } = run({ ...files, 'Mira.md': body });
    return { body: note(backup.notes, 'Mira').body, report };
  }

  it('turns wikilinks into id links, keeping display text and dropping headings', () => {
    expect(convert('[[Star Elves]], [[Multisaves#Mental|a save]], ![[Akhra Island]], [[Multisaves#Mental]]').body).toBe(
      `[[id:${loreElves}]], [[id:${saves}|a save]], [[id:${island}]], [[id:${saves}]]`,
    );
  });

  it('prefers the note nearest the root, and uses paths when given', () => {
    expect(convert('[[Star Elves]] [[Other/Star Elves]]').body).toBe(`[[id:${loreElves}]] [[id:${otherElves}]]`);
  });

  it('keeps the alias as the visible text when a link uses one', () => {
    expect(convert('[[Elves of the Stars]]').body).toBe(`[[id:${loreElves}|Elves of the Stars]]`);
  });

  it('turns markdown links to notes into id links', () => {
    expect(
      convert(
        '[an island](Akhra%20Island.md) [saves](../Rules/Multisaves.md#Mental) [Akhra Island](<Akhra Island.md>) [site](https://example.com)',
      ).body,
    ).toBe(`[[id:${island}|an island]] [[id:${saves}|saves]] [[id:${island}]] [site](https://example.com)`);
  });

  it('keeps links to missing notes as broken title links, and counts them', () => {
    const { body, report } = convert("[[Trih]] [Blood](Unity's%20Blood) [[Trih|the jester]]");
    expect(body).toBe("[[Trih]] [[Unity's Blood|Blood]] [[Trih|the jester]]");
    expect(report.brokenLinks).toEqual(
      new Map([
        ['Trih', 2],
        ["Unity's Blood", 1],
      ]),
    );
  });

  it('replaces attachments with a note saying they were not imported', () => {
    const { body, report } = convert('![[map.png]] ![alt](images/city%20map.jpg)');
    expect(body).toBe('*(not imported: map.png)* *(not imported: city map.jpg)*');
    expect(report.attachments).toBe(2);
  });

  it('drops custom text from escaped table links so the table stays intact', () => {
    expect(convert('| [[Multisaves\\|saves]] |').body).toBe(`| [[id:${saves}]] |`);
  });

  it('leaves links in code alone', () => {
    const code = '`[[Multisaves]]`\n```\n[[Multisaves]]\n```';
    expect(convert(code).body).toBe(code);
  });
});

describe('importVault: other Obsidian syntax', () => {
  it('turns callouts into bold labels', () => {
    const { backup } = run({ 'A.md': '> [!note]- Spoilers\n> hidden\n> [!WARNING]' });
    expect(backup.notes[0]?.body).toBe('> **Note:** Spoilers\n> hidden\n> **Warning**');
  });

  it('handles Windows line endings and a byte order mark', () => {
    const { backup } = run({ 'NPCs/A.md': '﻿---\r\nstatus: ok\r\n---\r\nLine one\r\nLine two' });
    expect(backup.notes[0]).toMatchObject({ fields: { status: 'ok' }, body: 'Line one\nLine two' });
  });
});

describe('importVault: the result is a valid backup', () => {
  it('survives a zip round trip and imports with its links indexed', async () => {
    // Real ids this time: backups only accept UUIDs.
    const { backup } = importVault(
      [
        { path: 'Places/Waterdeep.md', text: '' },
        { path: 'NPCs/Mira.md', text: '---\nlocation: "[[Waterdeep]]"\n---\nLives in [[Waterdeep]].' },
      ],
      { campaignName: 'Vault' },
    );
    const restored = backupFromZip(await backupToZip(backup));
    await importCampaign(restored);

    const mira = note(backup.notes, 'Mira');
    const waterdeep = note(backup.notes, 'Waterdeep');
    const links = await db.linkIndex.where('[targetKind+targetId]').equals(['note', waterdeep.id]).toArray();
    expect(links.map((link) => [link.sourceId, link.via]).sort()).toEqual([
      [mira.id, 'field'],
      [mira.id, 'wikilink'],
    ]);
  });
});

describe('importVault: maps', () => {
  /** Notes, plus images (by path) whose bytes don't matter. */
  function runMaps(
    files: Record<string, string>,
    imagePaths: string[],
    maps?: MapChoices,
    templates?: Record<string, TemplateType>,
  ) {
    let count = 0;
    return importVault(
      Object.entries(files).map(([path, text]) => ({ path, text })),
      {
        campaignName: 'Vault',
        now: 1000,
        newId: () => `id-${++count}`,
        templates,
        maps,
        images: imagePaths.map((path) => ({ path, blob: new Blob(['x']) })),
      },
    );
  }

  const vault = {
    'Places/Sword Coast.md': '![[coast.png]]',
    'Places/Waterdeep.md': 'parent: [[Sword Coast]]\n\n![[waterdeep.png|400]] and ![[sign.png]]',
    'Places/Neverwinter.md': '---\nparent: "[[Sword Coast]]"\nmap: neverwinter.png\n---\n',
    'NPCs/Mira.md': 'Has a picture: ![[mira.png]]',
  };
  const images = ['art/coast.png', 'art/waterdeep.png', 'art/sign.png', 'art/neverwinter.png', 'art/mira.png'];

  it('imports images in a Maps folder or linked from a location note, and lists the rest', () => {
    const { report } = runMaps({ ...vault, 'Places/Sword Coast.md': '' }, [
      ...images,
      'World Maps/coast.png',
      'Templates/t.png',
      '.hidden/h.png',
    ]);
    expect(report.maps.map(({ path, imported, reason }) => [path, imported, reason])).toEqual([
      ['art/coast.png', false, 'not in a Maps folder or a location note'],
      ['art/mira.png', false, 'shown in a note'],
      ['art/neverwinter.png', true, 'linked from "Neverwinter"'],
      ['art/sign.png', true, 'linked from "Waterdeep"'],
      ['art/waterdeep.png', true, 'linked from "Waterdeep"'],
      ['World Maps/coast.png', true, 'folder "World Maps"'],
    ]);
  });

  it("sets each location's region map, from its map field or else the first map it links to", () => {
    const { backup } = runMaps(vault, images);
    const mapId = (title: string) => backup.maps.find((map) => map.title === title)?.id;
    expect(note(backup.notes, 'Waterdeep').fields.regionMap).toEqual({ kind: 'map', id: mapId('waterdeep') });
    expect(note(backup.notes, 'Neverwinter').fields.regionMap).toEqual({ kind: 'map', id: mapId('neverwinter') });
    // Embeds become map links (showing the map's title); embedded images that aren't maps are shown in the note.
    expect(note(backup.notes, 'Waterdeep').body).toBe(`[[map:${mapId('waterdeep')}]] and [[map:${mapId('sign')}]]`);
    const mira = /^Has a picture: !\[\]\(image:(id-\d+)\)$/.exec(note(backup.notes, 'Mira').body);
    expect(mira).not.toBeNull();
    const miraImage = backup.images.find((image) => image.id === mira?.[1]);
    expect(miraImage?.blob.type).toBe('image/png');
    expect(backup.maps.some((map) => map.imageBlobId === mira?.[1])).toBe(false);
  });

  it('stores an image embedded in several notes once, keeps alt text, and drops embed sizes', () => {
    const { backup } = runMaps(
      { 'A.md': '![[art/mira.png|200]] ![Mira smiling](art/mira.png)', 'B.md': '![[mira.png|Mira]]' },
      ['art/mira.png'],
    );
    const id = backup.images[0]?.id;
    expect(backup.images).toHaveLength(1);
    expect(note(backup.notes, 'A').body).toBe(`![](image:${id}) ![Mira smiling](image:${id})`);
    expect(note(backup.notes, 'B').body).toBe(`![Mira](image:${id})`);
  });

  it('shows a ticked-as-map image as a map link, not a note image', () => {
    const { backup } = runMaps({ 'B.md': '![[mira.png]]' }, ['art/mira.png'], { included: { 'art/mira.png': true } });
    expect(backup.images).toHaveLength(1);
    expect(note(backup.notes, 'B').body).toBe(`[[map:${backup.maps[0]?.id}]]`);
  });

  it('builds the tree from parent locations and pins each child on its parent', () => {
    const { backup, report } = runMaps(vault, images);
    const byTitle = new Map(backup.maps.map((map) => [map.title, map]));
    const coast = byTitle.get('coast')!;
    expect(byTitle.get('waterdeep')?.primaryParentMapId).toBe(coast.id);
    expect(byTitle.get('neverwinter')?.primaryParentMapId).toBe(coast.id);
    expect(coast.primaryParentMapId).toBeUndefined();
    // The sign is no location's region map, so it is at the top level.
    expect(byTitle.get('sign')?.primaryParentMapId).toBeUndefined();
    expect(report.maps.find((map) => map.path === 'art/waterdeep.png')).toMatchObject({
      parentPath: 'art/coast.png',
      locations: ['Waterdeep'],
    });

    // Two children: spread around a circle, by title.
    expect(backup.pins.map(({ mapId, x, y, target }) => ({ mapId, x, y, target }))).toEqual([
      { mapId: coast.id, x: 50, y: 25, target: { kind: 'map', id: byTitle.get('neverwinter')?.id } },
      { mapId: coast.id, x: 50, y: 75, target: { kind: 'map', id: byTitle.get('waterdeep')?.id } },
    ]);
  });

  it('places one child pin in the middle and several around a circle', () => {
    expect(childPinPositions(1)).toEqual([{ x: 50, y: 50 }]);
    expect(childPinPositions(4)).toEqual([
      { x: 50, y: 25 },
      { x: 75, y: 50 },
      { x: 50, y: 75 },
      { x: 25, y: 50 },
    ]);
  });

  it('follows choices made by hand: ticks, parents, and children of unticked maps moving up', () => {
    const { backup, report } = runMaps(vault, images, {
      included: { 'art/mira.png': true, 'art/coast.png': false },
      parents: { 'art/sign.png': 'art/waterdeep.png', 'art/mira.png': 'art/coast.png' },
    });
    expect(backup.maps.map((map) => map.title).sort()).toEqual(['mira', 'neverwinter', 'sign', 'waterdeep']);
    const parents = Object.fromEntries(report.maps.map((map) => [map.path, map.parentPath]));
    expect(parents).toEqual({
      'art/coast.png': undefined,
      'art/mira.png': undefined, // its parent isn't imported
      'art/neverwinter.png': undefined,
      'art/sign.png': 'art/waterdeep.png',
      'art/waterdeep.png': undefined,
    });
    // Mira's picture was ticked by hand, so her embed is now a map link.
    expect(note(backup.notes, 'Mira').body).toContain('[[map:');
  });

  it('breaks loops in the tree, keeping the first map by path at the top', () => {
    const { report } = runMaps(vault, images, {
      parents: { 'art/coast.png': 'art/waterdeep.png' },
    });
    const parents = Object.fromEntries(report.maps.map((map) => [map.path, map.parentPath]));
    expect(parents['art/coast.png']).toBeUndefined();
    expect(parents['art/waterdeep.png']).toBe('art/coast.png');
  });

  it('uses the templates chosen on the notes page', () => {
    const { report } = runMaps(vault, images, undefined, { 'NPCs/Mira.md': 'location' });
    expect(report.maps.find((map) => map.path === 'art/mira.png')?.imported).toBe(true);
  });

  it('survives a zip round trip with its images and pins', async () => {
    const { backup } = importVault(
      [
        { path: 'Places/Sword Coast.md', text: '![[coast.png]]' },
        { path: 'Places/Waterdeep.md', text: 'parent: [[Sword Coast]]\n![[waterdeep.png]]' },
      ],
      {
        campaignName: 'Vault',
        images: [
          { path: 'coast.png', blob: new Blob(['coast']), modifiedAt: 1234.5 },
          { path: 'waterdeep.png', blob: new Blob(['city']) },
        ],
      },
    );
    expect(backup.images.map((image) => image.blob.type)).toEqual(['image/png', 'image/png']);
    const restored = backupFromZip(await backupToZip(backup));
    expect(restored.maps.map((map) => map.createdAt)).toContain(1234);
    await importCampaign(restored);
    const waterdeep = backup.maps.find((map) => map.title === 'waterdeep')!;
    const links = await db.linkIndex.where('[targetKind+targetId]').equals(['map', waterdeep.id]).toArray();
    expect(links.map((link) => link.via).sort()).toEqual(['field', 'pin', 'wikilink']);
  });
});

describe('importVault: text files, other notes apps, tags, main images', () => {
  it('reads .txt files as notes and ignores other files', () => {
    expect(shouldReadVaultFile('Notes/Mira.txt')).toBe(true);
    expect(shouldReadVaultFile('Notes/Mira.markdown')).toBe(true);
    expect(shouldReadVaultFile('Notes/Mira.pdf')).toBe(false);
    const { backup } = run({
      'NPCs/Mira.txt': 'status: alive\nSees [[Waterdeep]].',
      'Waterdeep.text': 'A city.',
    });
    expect(backup.notes.map((n) => n.title).sort()).toEqual(['Mira', 'Waterdeep']);
    const mira = note(backup.notes, 'Mira');
    expect(mira.template).toBe('npc');
    expect(mira.fields.status).toBe('alive');
    expect(mira.body).toContain(`[[id:${note(backup.notes, 'Waterdeep').id}]]`);
  });

  it('drops a Notion suffix from titles and still resolves links that use it', () => {
    const hex = '0123456789abcdef0123456789abcdef';
    const { backup } = run({
      [`Waterdeep ${hex}.md`]: 'A city.',
      'Mira.md': `Lives in [Waterdeep](Waterdeep%20${hex}.md) and [[Waterdeep ${hex}]].`,
    });
    const waterdeep = note(backup.notes, 'Waterdeep');
    const body = note(backup.notes, 'Mira').body;
    expect(body).toBe(`Lives in [[id:${waterdeep.id}]] and [[id:${waterdeep.id}]].`);
  });

  it('reads Logseq-style tags and alias lines', () => {
    const { backup } = run({ 'Mira.md': 'tags:: rogue, Harpers\nalias:: The Red\ntitle:: Mira the Red\nBody.' });
    const mira = note(backup.notes, 'Mira');
    expect(noteTags(mira)).toEqual(['rogue', 'Harpers']);
    expect(mira.aliases).toEqual(['The Red', 'Mira the Red']);
    expect(mira.body).toBe('Body.');
  });

  it('takes tags from frontmatter, tags lines, and inline hashtags, nested ones included', () => {
    const { backup } = run({
      'A.md': '---\ntags:\n  - weapons/slashing\n  - dark elves\n---\nText #Plot and #a/b, not `#code`.\n# Heading',
      'B.md': 'Tags: #one #two\n',
    });
    expect(noteTags(note(backup.notes, 'A'))).toEqual(['weapons/slashing', 'dark elves', 'Plot', 'a/b']);
    expect(noteTags(note(backup.notes, 'B'))).toEqual(['one', 'two']);
    expect(note(backup.notes, 'A').body).toContain('#Plot');
  });

  it('writes no **tags:** line', () => {
    const { backup } = run({ 'A.md': '---\ntags: [x]\n---\nBody' });
    expect(note(backup.notes, 'A').body).toBe('Body');
  });

  it('makes a frontmatter image the note main image', () => {
    const { backup } = importVault([{ path: 'NPCs/Mira.md', text: '---\nimage: "[[images/mira.png]]"\n---\nBody' }], {
      campaignName: 'Vault',
      images: [{ path: 'images/mira.png', blob: new Blob(['x']) }],
    });
    const mira = note(backup.notes, 'Mira');
    expect(mira.fields[MAIN_IMAGE_FIELD_KEY]).toBe(backup.images[0]?.id);
    expect(backup.maps).toHaveLength(0);
    expect(mira.body).toBe('Body');
  });
});
