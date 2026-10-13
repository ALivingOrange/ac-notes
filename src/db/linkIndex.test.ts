import { describe, expect, it } from 'vitest';
import { buildNameIndex, toStorage } from '../lib/wikilinks';
import { createCampaign } from './campaigns';
import {
  clearLinkIndex,
  deleteLinksForSource,
  getAllLinks,
  getBacklinks,
  getOutgoingLinks,
  linksFromNote,
  rebuildLinkIndex,
  setLinksForSource,
} from './linkIndex';
import { createMap, deleteMap } from './maps';
import { createNote, createStubForLink, deleteNote, listNotes, updateNote } from './notes';
import { createPin, deletePin, updatePin } from './pins';
import type { Note } from './schema';

describe('linkIndex repository', () => {
  it("replaces a source's links instead of appending, and stores each link once", async () => {
    await setLinksForSource('note', 'tavern', [
      { targetKind: 'note', targetId: 'durnan', via: 'wikilink' },
      { targetKind: 'note', targetId: 'durnan', via: 'wikilink' },
      { targetKind: 'map', targetId: 'city-map', via: 'field' },
    ]);
    expect(await getOutgoingLinks('note', 'tavern')).toHaveLength(2);

    await setLinksForSource('note', 'tavern', [{ targetKind: 'note', targetId: 'volo', via: 'wikilink' }]);
    expect(await getOutgoingLinks('note', 'tavern')).toEqual([
      { sourceKind: 'note', sourceId: 'tavern', targetKind: 'note', targetId: 'volo', via: 'wikilink' },
    ]);
    expect(await getBacklinks('note', 'durnan')).toEqual([]);
  });

  it('finds backlinks from every source and via, and keeps other sources intact', async () => {
    await setLinksForSource('note', 'tavern', [{ targetKind: 'note', targetId: 'durnan', via: 'wikilink' }]);
    await setLinksForSource('note', 'guild', [{ targetKind: 'note', targetId: 'durnan', via: 'field' }]);
    await setLinksForSource('map', 'city-map', [{ targetKind: 'note', targetId: 'durnan', via: 'pin' }]);

    const backlinks = await getBacklinks('note', 'durnan');
    expect(backlinks.map((link) => `${link.sourceKind}:${link.sourceId}:${link.via}`).sort()).toEqual([
      'map:city-map:pin',
      'note:guild:field',
      'note:tavern:wikilink',
    ]);

    await deleteLinksForSource('note', 'guild');
    expect(await getBacklinks('note', 'durnan')).toHaveLength(2);
    expect(await getAllLinks()).toHaveLength(2);

    await clearLinkIndex();
    expect(await getAllLinks()).toEqual([]);
  });

  it('only indexes link fields that belong to the note\'s current template', () => {
    const note: Note = {
      id: 'volo',
      campaignId: 'c',
      title: 'Volo',
      aliases: [],
      template: 'faction',
      fields: {
        leader: { kind: 'note', id: 'laeral' },
        // Left over from when this note used the npc template.
        location: { kind: 'note', id: 'waterdeep' },
        status: 'Alive',
      },
      body: '[[id:durnan]] [[id:durnan|again]] [[map:coast]] [[Unresolved]]',
      createdAt: 1,
      updatedAt: 1,
    };
    expect(linksFromNote(note)).toEqual([
      { targetKind: 'note', targetId: 'durnan', via: 'wikilink' },
      { targetKind: 'map', targetId: 'coast', via: 'wikilink' },
      { targetKind: 'note', targetId: 'laeral', via: 'field' },
    ]);
  });

  it('a full rebuild produces exactly the rows that incremental updates produced', async () => {
    const campaign = await createCampaign('Waterdeep');
    // Saves a body the way the editor does: typed with titles, stored with ids.
    const writeBody = async (noteId: string, editorText: string) => {
      const index = buildNameIndex(await listNotes(campaign.id));
      await updateNote(noteId, { body: toStorage(editorText, index) });
    };

    const city = await createNote({ campaignId: campaign.id, title: 'Waterdeep', template: 'location' });
    const volo = await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc', aliases: ['Volothamp'] });
    const harpers = await createNote({
      campaignId: campaign.id,
      title: 'Harpers',
      template: 'faction',
      fields: { headquarters: { kind: 'note', id: city.id }, leader: { kind: 'note', id: volo.id } },
    });
    await updateNote(volo.id, {
      fields: { location: { kind: 'note', id: city.id }, faction: { kind: 'note', id: harpers.id } },
    });
    await writeBody(city.id, 'Home of [[Volothamp]] and the [[harpers]]. Also [[Blackstaff Tower]].');
    await writeBody(volo.id, 'Lives in [[Waterdeep|the city]] and talks about [[Volo]] a lot.');
    await createStubForLink(city.id, 'Blackstaff Tower');
    await updateNote(harpers.id, { template: 'blank' }); // hides its link fields
    await updateNote(harpers.id, { template: 'faction' }); // and brings them back
    await updateNote(volo.id, { template: 'item' }); // keeps "location", hides "faction"
    // Pins: a map that pins notes and another map, then changes and deletes some.
    const world = await createMap({ campaignId: campaign.id, title: 'World', image: new Blob(['w']) });
    const coast = await createMap({ campaignId: campaign.id, title: 'Coast', image: new Blob(['c']) });
    const toCoast = await createPin({ mapId: world.id, x: 40, y: 40, target: { kind: 'map', id: coast.id } });
    await createPin({ mapId: world.id, x: 45, y: 45, target: { kind: 'note', id: city.id } });
    await createPin({ mapId: coast.id, x: 1, y: 1, target: { kind: 'note', id: volo.id } });
    await createPin({ mapId: coast.id, x: 2, y: 2, target: { kind: 'url', url: 'https://example.com' } });
    const temporary = await createPin({ mapId: coast.id, x: 3, y: 3, target: { kind: 'note', id: harpers.id } });
    await updatePin(toCoast.id, { label: 'The coast', x: 41 });
    await deletePin(temporary.id);
    const doomed = await createMap({ campaignId: campaign.id, title: 'Doomed', image: new Blob(['d']) });
    await createPin({ mapId: doomed.id, x: 5, y: 5, target: { kind: 'note', id: volo.id } });
    await deleteMap(doomed.id);
    await updateNote(city.id, { fields: { regionMap: { kind: 'map', id: world.id } } });
    // One link goes to a map that was deleted above; it stays in the index like a dangling note link.
    await updateNote(harpers.id, { body: `Meet at [[map:${coast.id}]] or [[map:${doomed.id}]].` });

    await deleteNote(city.id); // links to it stay, links from it go

    const incremental = await getAllLinks();
    expect(incremental.length).toBeGreaterThanOrEqual(5);
    expect(incremental.filter((link) => link.via === 'pin')).toHaveLength(3);
    expect(incremental.filter((link) => link.targetKind === 'map' && link.via === 'wikilink')).toHaveLength(2);

    await rebuildLinkIndex();
    expect(await getAllLinks()).toEqual(incremental);

    // A rebuild also repairs an index that was damaged somehow.
    await setLinksForSource('note', 'ghost', [{ targetKind: 'note', targetId: volo.id, via: 'wikilink' }]);
    await deleteLinksForSource('note', harpers.id);
    await rebuildLinkIndex();
    expect(await getAllLinks()).toEqual(incremental);
  });
});
