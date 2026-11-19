// @vitest-environment jsdom
// The active session's sidebar list and the bookmark button on a note's page.

import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createCampaign } from '../../db/campaigns';
import { createNote, getNote, startNewSession } from '../../db/notes';
import { relevantLine } from '../../lib/sessionLog';
import { renderApp, SAVE_TIMEOUT } from '../../test/renderApp';

describe('session items', () => {
  it('lists a note made during the session', async () => {
    const campaign = await createCampaign('Sword Coast');
    await startNewSession(campaign.id, 'Session 0');
    await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc' });
    renderApp(campaign.id);

    const list = await screen.findByRole('navigation', { name: /In this session/ });
    expect(await within(list).findByRole('link', { name: 'Volo' })).toBeTruthy();
  });

  it('bookmarks a note into the session and removes it again', async () => {
    const campaign = await createCampaign('Sword Coast');
    // Made before the session starts, so it isn't in the list yet.
    const note = await createNote({ campaignId: campaign.id, title: 'Elminster', template: 'npc' });
    const session = await startNewSession(campaign.id, 'Session 0');
    const { user } = renderApp(campaign.id, `#/note/${note.id}`);

    const list = await screen.findByRole('navigation', { name: /In this session/ });
    expect(within(list).queryByRole('link', { name: 'Elminster' })).toBeNull();

    await user.click(await screen.findByRole('button', { name: 'Relevant to this session' }));
    await waitFor(async () => {
      expect((await getNote(session.id))?.body).toContain(relevantLine({ kind: 'note', id: note.id }));
    }, SAVE_TIMEOUT);
    expect(await within(list).findByRole('link', { name: 'Elminster' })).toBeTruthy();

    await user.click(screen.getByRole('button', { name: 'Relevant to this session' }));
    await waitFor(async () => {
      expect((await getNote(session.id))?.body).not.toContain(relevantLine({ kind: 'note', id: note.id }));
    }, SAVE_TIMEOUT);
    await waitFor(() => expect(within(list).queryByRole('link', { name: 'Elminster' })).toBeNull());
  });

  it('has no bookmark button without an active session', async () => {
    const campaign = await createCampaign('Sword Coast');
    const note = await createNote({ campaignId: campaign.id, title: 'Elminster', template: 'npc' });
    renderApp(campaign.id, `#/note/${note.id}`);

    await screen.findByDisplayValue('Elminster');
    expect(screen.queryByRole('button', { name: 'Relevant to this session' })).toBeNull();
  });
});
