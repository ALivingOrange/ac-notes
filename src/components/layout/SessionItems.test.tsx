// @vitest-environment jsdom
// The active session's sidebar list and the bookmark button on a note's page.

import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createCampaign } from '../../db/campaigns';
import { createNote, getNote, startNewSession } from '../../db/notes';
import { loadPreference } from '../../lib/preferences';
import { relevantLine } from '../../lib/sessionLog';
import { renderApp, SAVE_TIMEOUT } from '../../test/renderApp';

// jsdom has no pointer capture; the resize handle calls it when a double-click presses on it.
Element.prototype.setPointerCapture ??= () => {};

describe('session items', () => {
  it('lists a note made during the session', async () => {
    const campaign = await createCampaign('Sword Coast');
    await startNewSession(campaign.id, 'Session 0');
    await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc' });
    renderApp(campaign.id);

    const list = await screen.findByRole('navigation', { name: /In this session/ });
    expect(await within(list).findByRole('link', { name: 'Volo' })).toBeTruthy();
  });

  it('resizes the list with the handle and remembers the height', async () => {
    const campaign = await createCampaign('Sword Coast');
    await startNewSession(campaign.id, 'Session 0');
    await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc' });
    const { user } = renderApp(campaign.id);

    const nav = await screen.findByRole('navigation', { name: /In this session/ });
    await within(nav).findByRole('link', { name: 'Volo' });
    const handle = within(nav).getByRole('separator', { name: 'Resize the session list' });
    const list = within(nav).getByRole('list').parentElement!;
    expect(list.style.height).toBe('');

    // jsdom lays nothing out, so the list measures 0: one step lands on the 48px minimum, the next adds 24.
    handle.focus();
    await user.keyboard('{ArrowDown}{ArrowDown}');
    expect(list.style.height).toBe('72px');
    expect(loadPreference('sessionListHeight')).toBe('72');

    await user.dblClick(handle);
    expect(list.style.height).toBe('');
    expect(loadPreference('sessionListHeight')).toBeUndefined();
  });

  it('collapses the list by its heading, out of the pinned block, and remembers it', async () => {
    const campaign = await createCampaign('Sword Coast');
    await startNewSession(campaign.id, 'Session 0');
    await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc' });
    const { user } = renderApp(campaign.id);

    const nav = await screen.findByRole('navigation', { name: /In this session/ });
    await within(nav).findByRole('link', { name: 'Volo' });
    expect(nav.closest('.sidebar-session')).not.toBeNull();

    await user.click(within(nav).getByRole('button', { name: /In this session/ }));
    const collapsed = await screen.findByRole('navigation', { name: /In this session/ });
    expect(within(collapsed).queryByRole('link', { name: 'Volo' })).toBeNull();
    expect(within(collapsed).queryByRole('separator')).toBeNull();
    expect(collapsed.closest('.sidebar-session')).toBeNull();
    // The session notice stays pinned.
    expect(document.querySelector('.sidebar-session')).not.toBeNull();
    expect(loadPreference('sessionItemsCollapsed')).toBe('yes');

    await user.click(within(collapsed).getByRole('button', { name: /In this session/ }));
    const expanded = await screen.findByRole('navigation', { name: /In this session/ });
    expect(within(expanded).getByRole('link', { name: 'Volo' })).toBeTruthy();
    expect(expanded.closest('.sidebar-session')).not.toBeNull();
  });

  it('shows the resize handle before anything is in the session', async () => {
    const campaign = await createCampaign('Sword Coast');
    await startNewSession(campaign.id, 'Session 0');
    renderApp(campaign.id);

    const nav = await screen.findByRole('navigation', { name: /In this session/ });
    expect(within(nav).getByRole('separator', { name: 'Resize the session list' })).toBeTruthy();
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
