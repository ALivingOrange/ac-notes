import { describe, expect, it } from 'vitest';
import { getBacklinks, setLinksForSource } from '../db/linkIndex';
import { createMap, deleteMap, listMaps } from '../db/maps';
import { createCampaign } from '../db/campaigns';
import { createNote, deleteNote, listNotes, updateNote } from '../db/notes';
import type { CampaignMap, LinkIndexEntry, LinkRef, Note } from '../db/schema';
import { groupBacklinks } from './backlinks';

/** Backlinks of `target` as the panel would group them, read from the database. */
async function panelGroups(campaignId: string, target: LinkRef) {
  const notes = await listNotes(campaignId);
  const maps = await listMaps(campaignId);
  return groupBacklinks(
    target,
    await getBacklinks(target.kind, target.id),
    new Map<string, Note>(notes.map((note) => [note.id, note])),
    new Map<string, CampaignMap>(maps.map((map) => [map.id, map])),
  );
}

describe('groupBacklinks', () => {
  it('groups by wikilink, field, then pin; sorts by title; names the linking fields', async () => {
    const { id: campaignId } = await createCampaign('Waterdeep');
    const city = await createNote({ campaignId, title: 'Waterdeep', template: 'location' });
    const ref = { kind: 'note', id: city.id } as const;
    await createNote({ campaignId, title: 'Volo', template: 'npc', body: `Lives in [[id:${city.id}]].` });
    await createNote({ campaignId, title: 'durnan', template: 'npc', fields: { location: ref } });
    await createNote({ campaignId, title: 'Blackstaff', template: 'item', fields: { owner: ref, location: ref } });
    await createNote({
      campaignId,
      title: 'Harpers',
      template: 'faction',
      fields: { headquarters: ref },
      body: `Based in [[id:${city.id}]].`,
    });
    const swordCoast = await createMap({ campaignId, title: 'Sword Coast', image: new Blob(['png']) });
    // Pins feed the index in Phase 3; until then, write the map's row directly.
    await setLinksForSource('map', swordCoast.id, [{ targetKind: 'note', targetId: city.id, via: 'pin' }]);
    // A note linking to itself isn't a backlink.
    await updateNote(city.id, { body: `[[id:${city.id}]]` });

    const groups = await panelGroups(campaignId, ref);

    expect(groups.map((group) => group.via)).toEqual(['wikilink', 'field', 'pin']);
    expect(groups[0]?.sources.map((source) => source.title)).toEqual(['Harpers', 'Volo']);
    expect(groups[1]?.sources.map((source) => [source.title, source.detail])).toEqual([
      ['Blackstaff', 'Owner, Location'],
      ['durnan', 'Location'],
      ['Harpers', 'Headquarters'],
    ]);
    expect(groups[2]?.sources).toEqual([{ kind: 'map', id: swordCoast.id, title: 'Sword Coast' }]);
  });

  it('reflects deletions: deleted or edited sources stop showing, and empty groups disappear', async () => {
    const { id: campaignId } = await createCampaign('Waterdeep');
    const city = await createNote({ campaignId, title: 'Waterdeep', template: 'location' });
    const ref = { kind: 'note', id: city.id } as const;
    const volo = await createNote({ campaignId, title: 'Volo', template: 'npc', body: `[[id:${city.id}]]` });
    const durnan = await createNote({ campaignId, title: 'Durnan', template: 'npc', fields: { location: ref } });
    const map = await createMap({ campaignId, title: 'Sword Coast', image: new Blob(['png']) });
    await setLinksForSource('map', map.id, [{ targetKind: 'note', targetId: city.id, via: 'pin' }]);
    expect((await panelGroups(campaignId, ref)).map((group) => group.via)).toEqual(['wikilink', 'field', 'pin']);

    await deleteNote(volo.id);
    await updateNote(durnan.id, { fields: {} });
    expect((await panelGroups(campaignId, ref)).map((group) => group.via)).toEqual(['pin']);

    await deleteMap(map.id);
    expect(await panelGroups(campaignId, ref)).toEqual([]);
  });

  it('skips rows whose source is gone instead of failing', () => {
    const entries: LinkIndexEntry[] = [
      { sourceKind: 'note', sourceId: 'ghost', targetKind: 'note', targetId: 'city', via: 'wikilink' },
      { sourceKind: 'map', sourceId: 'lost-map', targetKind: 'note', targetId: 'city', via: 'pin' },
    ];
    expect(groupBacklinks({ kind: 'note', id: 'city' }, entries, new Map(), new Map())).toEqual([]);
  });
});
