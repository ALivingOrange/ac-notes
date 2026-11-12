// @vitest-environment jsdom
// The map title autosaves (invariant 6).

import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createCampaign } from '../../db/campaigns';
import { createMap, getMap } from '../../db/maps';
import { renderApp, SAVE_TIMEOUT } from '../../test/renderApp';

describe('MapPage', () => {
  it('autosaves the map title after a pause in typing, and the sidebar follows', async () => {
    const campaign = await createCampaign('Sword Coast');
    const image = new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>'], { type: 'image/svg+xml' });
    const map = await createMap({ campaignId: campaign.id, title: 'Faerûn', image });
    const { user, container } = renderApp(campaign.id, `#/map/${map.id}`);

    const title = await screen.findByRole('textbox', { name: 'Map title' });
    await user.clear(title);
    await user.type(title, 'The Realms');
    expect((await getMap(map.id))?.title).toBe('Faerûn');

    await waitFor(async () => expect((await getMap(map.id))?.title).toBe('The Realms'), SAVE_TIMEOUT);
    const sidebar = container.querySelector<HTMLElement>('aside.sidebar')!;
    expect(await within(sidebar).findByText('The Realms')).toBeTruthy();
  });
});
