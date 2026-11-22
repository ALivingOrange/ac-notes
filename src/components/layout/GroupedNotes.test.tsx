// @vitest-environment jsdom
// The sidebar's note list: grouped by template by default, and each template collapses.

import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createCampaign } from '../../db/campaigns';
import { createNote } from '../../db/notes';
import { renderApp } from '../../test/renderApp';

describe('grouped notes', () => {
  it('groups by template by default and collapses a template when its heading is clicked', async () => {
    const campaign = await createCampaign('Sword Coast');
    await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc' });
    await createNote({ campaignId: campaign.id, title: 'Waterdeep', template: 'location' });
    const { user } = renderApp(campaign.id);

    const list = await screen.findByRole('navigation', { name: /^Notes/ });
    expect((within(list).getByRole('combobox', { name: 'Group notes' }) as HTMLSelectElement).value).toBe('template');
    const heading = await within(list).findByRole('button', { name: /Character/ });
    expect(heading.getAttribute('aria-expanded')).toBe('true');
    expect(within(list).getByRole('link', { name: 'Volo' })).toBeTruthy();

    await user.click(heading);
    expect(heading.getAttribute('aria-expanded')).toBe('false');
    await waitFor(() => expect(within(list).queryByRole('link', { name: 'Volo' })).toBeNull());
    expect(within(list).getByRole('link', { name: 'Waterdeep' })).toBeTruthy();

    await user.click(heading);
    expect(await within(list).findByRole('link', { name: 'Volo' })).toBeTruthy();
  });
});
