import { describe, expect, it } from 'vitest';
import { createCampaign, getCampaign, listCampaigns, renameCampaign } from './campaigns';

describe('campaigns repository', () => {
  it('creates, lists, and renames campaigns', async () => {
    const curse = await createCampaign('Curse of Strahd');
    await createCampaign('assassins of the Abyss');

    expect(await getCampaign(curse.id)).toEqual(curse);
    expect((await listCampaigns()).map((c) => c.name)).toEqual(['assassins of the Abyss', 'Curse of Strahd']);

    const renamed = await renameCampaign(curse.id, 'Barovia');
    expect(renamed).toEqual({ id: curse.id, name: 'Barovia' });
    expect(await getCampaign(curse.id)).toEqual(renamed);
  });

  it('throws when renaming a campaign that does not exist', async () => {
    await expect(renameCampaign('missing', 'Nope')).rejects.toThrow('Campaign not found');
  });
});
