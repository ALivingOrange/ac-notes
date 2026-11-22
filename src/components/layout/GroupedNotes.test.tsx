// @vitest-environment jsdom
// The sidebar's note list: grouped by template by default, and each group collapses.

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

  it('collapses a location group by its toggle, keeping the heading a link', async () => {
    const campaign = await createCampaign('Sword Coast');
    const waterdeep = await createNote({ campaignId: campaign.id, title: 'Waterdeep', template: 'location' });
    await createNote({
      campaignId: campaign.id,
      title: 'Volo',
      template: 'npc',
      fields: { location: { kind: 'note', id: waterdeep.id } },
    });
    const { user } = renderApp(campaign.id);

    const list = await screen.findByRole('navigation', { name: /^Notes/ });
    await user.selectOptions(within(list).getByRole('combobox', { name: 'Group notes' }), 'location');
    const toggle = await within(list).findByRole('button', { name: 'Collapse Waterdeep' });
    expect(within(list).getByRole('link', { name: /^Volo/ })).toBeTruthy();

    await user.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(toggle.getAttribute('aria-label')).toBe('Expand Waterdeep');
    await waitFor(() => expect(within(list).queryByRole('link', { name: /^Volo/ })).toBeNull());
    expect(within(list).getByRole('link', { name: 'Waterdeep' })).toBeTruthy();

    // Each grouping remembers its own: the templates are still open.
    await user.selectOptions(within(list).getByRole('combobox', { name: 'Group notes' }), 'template');
    expect(await within(list).findByRole('link', { name: /^Volo/ })).toBeTruthy();
  });
});

describe('collapsible sidebar sections', () => {
  it('collapses Maps, Needs template, and Notes by their headings', async () => {
    const campaign = await createCampaign('Sword Coast');
    await createNote({ campaignId: campaign.id, title: 'Stub', template: 'blank' });
    const { user } = renderApp(campaign.id);

    for (const name of [/^Maps/, /^Needs template/, /^Notes/]) {
      const list = await screen.findByRole('navigation', { name });
      const toggle = within(list).getByRole('button', { name });
      expect(toggle.getAttribute('aria-expanded')).toBe('true');
      await user.click(toggle);
      expect(toggle.getAttribute('aria-expanded')).toBe('false');
    }
    const needsTemplate = screen.getByRole('navigation', { name: /^Needs template/ });
    expect(within(needsTemplate).queryByRole('link', { name: 'Stub' })).toBeNull();
    const notes = screen.getByRole('navigation', { name: /^Notes/ });
    expect(within(notes).queryByRole('link', { name: 'Stub' })).toBeNull();
    expect(within(notes).queryByRole('combobox', { name: 'Group notes' })).toBeNull();
    expect(screen.queryByText(/Utterly mapless/)).toBeNull();
  });
});
