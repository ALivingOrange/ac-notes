// @vitest-environment jsdom
// The campaign name autosaves (invariant 6).

import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createCampaign, getCampaign } from '../../db/campaigns';
import { renderApp, SAVE_TIMEOUT } from '../../test/renderApp';

describe('CampaignPage', () => {
  it('autosaves the campaign name after a pause in typing, and the sidebar follows', async () => {
    const campaign = await createCampaign('Sword Coast');
    const { user, container } = renderApp(campaign.id, '#/campaign');

    const name = await screen.findByRole('textbox', { name: 'Campaign name' });
    await user.clear(name);
    await user.type(name, 'Out of the Abyss');
    expect((await getCampaign(campaign.id))?.name).toBe('Sword Coast');

    await waitFor(async () => expect((await getCampaign(campaign.id))?.name).toBe('Out of the Abyss'), SAVE_TIMEOUT);
    const sidebar = container.querySelector<HTMLElement>('aside.sidebar')!;
    expect(await within(sidebar).findByText('Out of the Abyss')).toBeTruthy();
  });
});
