// @vitest-environment jsdom
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createCampaign } from '../../db/campaigns';
import { createNote, deleteNote } from '../../db/notes';
import { renderApp } from '../../test/renderApp';

describe('LocalGraph', () => {
  it('shows linked notes as links and a deleted target as plain text', async () => {
    const campaign = await createCampaign('Sword Coast');
    const city = await createNote({ campaignId: campaign.id, title: 'Waterdeep', template: 'location' });
    const gone = await createNote({ campaignId: campaign.id, title: 'Doomed', template: 'blank' });
    const note = await createNote({
      campaignId: campaign.id,
      title: 'Volo',
      template: 'npc',
      body: `Lives in [[id:${city.id}]] and met [[id:${gone.id}]].`,
    });
    await deleteNote(gone.id);
    renderApp(campaign.id, `#/note/${note.id}`);

    const graph = await screen.findByRole('region', { name: /Connections/ });
    const link = within(graph).getByRole('link', { name: 'Waterdeep' });
    expect(link.getAttribute('href')).toBe(`#/note/${city.id}`);
    expect(within(graph).getAllByText('Deleted note').length).toBeGreaterThan(0);
    expect(within(graph).queryByRole('link', { name: 'Deleted note' })).toBeNull();
  });

  it('renders nothing for a note with no links', async () => {
    const campaign = await createCampaign('Sword Coast');
    const note = await createNote({ campaignId: campaign.id, title: 'Lonely', template: 'npc' });
    renderApp(campaign.id, `#/note/${note.id}`);

    await screen.findByText('Nothing links here yet.');
    expect(screen.queryByRole('region', { name: /Connections/ })).toBeNull();
  });
});
