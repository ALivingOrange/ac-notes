import { describe, expect, it } from 'vitest';
import {
  createCampaign,
  getCampaign,
  listCampaigns,
  recordRecentNote,
  RECENT_NOTES_LIMIT,
  renameCampaign,
  setFavoriteNote,
} from './campaigns';
import { createNote, deleteNote } from './notes';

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
});
