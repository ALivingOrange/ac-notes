import { describe, expect, it } from 'vitest';
import {
  countCampaignRecords,
  createCampaign,
  deleteCampaign,
  getCampaign,
  getCampaignToOpen,
  listCampaigns,
  recordRecentNote,
  RECENT_NOTES_LIMIT,
  renameCampaign,
  setActiveSession,
  setFavoriteNote,
} from './campaigns';
import { db } from './database';
import { getAllLinks } from './linkIndex';
import { createMap } from './maps';
import { createNote, deleteNote } from './notes';
import { createPin } from './pins';

describe('campaigns repository', () => {
  it('creates, lists, and renames campaigns', async () => {
    const curse = await createCampaign('Curse of Strahd');
    await createCampaign('assassins of the Abyss');

    expect(await getCampaign(curse.id)).toEqual(curse);
    expect((await listCampaigns()).map((c) => c.name)).toEqual(['assassins of the Abyss', 'Curse of Strahd']);

    const renamed = await renameCampaign(curse.id, 'Barovia');
    expect(renamed).toEqual({ id: curse.id, name: 'Barovia', favoriteNoteIds: [], recentNoteIds: [] });
    expect(await getCampaign(curse.id)).toEqual(renamed);
  });

  it('throws when renaming a campaign that does not exist', async () => {
    await expect(renameCampaign('missing', 'Nope')).rejects.toThrow('Campaign not found');
  });

  it('keeps recent notes most recent first, without repeats, up to the limit', async () => {
    const campaign = await createCampaign('Waterdeep');
    await recordRecentNote(campaign.id, 'a');
    await recordRecentNote(campaign.id, 'b');
    await recordRecentNote(campaign.id, 'a');
    expect((await getCampaign(campaign.id))?.recentNoteIds).toEqual(['a', 'b']);

    for (let i = 0; i < RECENT_NOTES_LIMIT + 2; i++) {
      await recordRecentNote(campaign.id, `note-${i}`);
    }
    const recent = (await getCampaign(campaign.id))?.recentNoteIds ?? [];
    expect(recent).toHaveLength(RECENT_NOTES_LIMIT);
    expect(recent[0]).toBe(`note-${RECENT_NOTES_LIMIT + 1}`);
  });

  it('stars and un-stars favorites; repeating either does nothing more', async () => {
    const campaign = await createCampaign('Waterdeep');
    await setFavoriteNote(campaign.id, 'volo', true);
    await setFavoriteNote(campaign.id, 'durnan', true);
    await setFavoriteNote(campaign.id, 'volo', true);
    expect((await getCampaign(campaign.id))?.favoriteNoteIds).toEqual(['volo', 'durnan']);

    await setFavoriteNote(campaign.id, 'volo', false);
    await setFavoriteNote(campaign.id, 'volo', false);
    expect((await getCampaign(campaign.id))?.favoriteNoteIds).toEqual(['durnan']);
  });

  it('deleting a note takes it out of favorites and recents', async () => {
    const campaign = await createCampaign('Waterdeep');
    const volo = await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc' });
    const durnan = await createNote({ campaignId: campaign.id, title: 'Durnan', template: 'npc' });
    for (const note of [volo, durnan]) {
      await setFavoriteNote(campaign.id, note.id, true);
      await recordRecentNote(campaign.id, note.id);
    }

    await deleteNote(volo.id);

    const after = await getCampaign(campaign.id);
    expect(after?.favoriteNoteIds).toEqual([durnan.id]);
    expect(after?.recentNoteIds).toEqual([durnan.id]);
  });

  it('opens the preferred campaign if it exists, else the first by name, else a new one', async () => {
    const first = await getCampaignToOpen(undefined);
    expect(first.name).toBe('Untitled campaign');
    expect(await getCampaignToOpen('deleted')).toEqual(first);

    const zeta = await createCampaign('Zeta');
    expect((await getCampaignToOpen(zeta.id)).id).toBe(zeta.id);
    expect(await listCampaigns()).toHaveLength(2);
  });

  it('starts and ends a session', async () => {
    const campaign = await createCampaign('Waterdeep');
    expect((await setActiveSession(campaign.id, 'session-1')).activeSessionId).toBe('session-1');
    const ended = await setActiveSession(campaign.id, undefined);
    expect(ended).toEqual({ ...campaign });
    expect('activeSessionId' in ended).toBe(false);
  });

  it('deleting a campaign deletes everything in it and nothing else', async () => {
    const doomed = await createCampaign('Doomed');
    const kept = await createCampaign('Kept');
    for (const campaign of [doomed, kept]) {
      const map = await createMap({ campaignId: campaign.id, title: 'Map', image: new Blob(['m']) });
      const note = await createNote({ campaignId: campaign.id, title: 'Note', template: 'location' });
      const location = { kind: 'note' as const, id: note.id };
      await createNote({ campaignId: campaign.id, title: 'Other', template: 'npc', fields: { location } });
      await createPin({ mapId: map.id, x: 1, y: 1, target: { kind: 'note', id: note.id } });
    }
    expect(await countCampaignRecords(doomed.id)).toEqual({ notes: 2, maps: 1 });

    await deleteCampaign(doomed.id);

    expect(await getCampaign(doomed.id)).toBeUndefined();
    expect(await countCampaignRecords(doomed.id)).toEqual({ notes: 0, maps: 0 });
    expect(await countCampaignRecords(kept.id)).toEqual({ notes: 2, maps: 1 });
    expect(await db.pins.count()).toBe(1);
    expect(await db.images.count()).toBe(1);
    // Only the kept campaign's links are left: its field link and its pin.
    const keptIds = new Set([...(await db.notes.toArray()), ...(await db.maps.toArray())].map((record) => record.id));
    const links = await getAllLinks();
    expect(links).toHaveLength(2);
    expect(links.every((link) => keptIds.has(link.sourceId))).toBe(true);
  });
});
