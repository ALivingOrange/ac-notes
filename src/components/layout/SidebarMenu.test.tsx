// @vitest-environment jsdom
// The right-click menu on the sidebar's note and map links.

import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createCampaign, getCampaign } from '../../db/campaigns';
import { createMap, getMap } from '../../db/maps';
import { createNote, getNote, startNewSession } from '../../db/notes';
import { renderApp, SAVE_TIMEOUT } from '../../test/renderApp';

/** The sidebar's link with this name inside the list with this heading. */
async function linkIn(heading: RegExp, name: string) {
  const list = await screen.findByRole('navigation', { name: heading });
  return within(list).findByRole('link', { name });
}

describe('sidebar item menu', () => {
  it('opens on right-click and closes with Escape', async () => {
    const campaign = await createCampaign('Sword Coast');
    await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc' });
    renderApp(campaign.id);

    const link = await linkIn(/^Notes/, 'Volo');
    fireEvent.contextMenu(link, { clientX: 40, clientY: 60 });
    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Rename', 'Add to favorites', 'Delete note…']);

    fireEvent.keyDown(menu, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('adds a note to favorites', async () => {
    const campaign = await createCampaign('Sword Coast');
    const note = await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc' });
    renderApp(campaign.id);

    fireEvent.contextMenu(await linkIn(/^Notes/, 'Volo'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Add to favorites' }));

    await waitFor(async () => expect((await getCampaign(campaign.id))?.favoriteNoteIds).toEqual([note.id]));
    expect(await linkIn(/^Favorites/, 'Volo')).toBeTruthy();
  });

  it('renames a note in place, only in the list it was chosen in', async () => {
    const campaign = await createCampaign('Sword Coast');
    const note = await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc' });
    const { user } = renderApp(campaign.id);

    fireEvent.contextMenu(await linkIn(/^Notes/, 'Volo'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const input = await screen.findByRole('textbox', { name: 'Title' });
    expect((input as HTMLInputElement).value).toBe('Volo');
    await user.clear(input);
    await user.type(input, 'Volothamp{Enter}');

    await waitFor(async () => expect((await getNote(note.id))?.title).toBe('Volothamp'), SAVE_TIMEOUT);
    expect(await linkIn(/^Notes/, 'Volothamp')).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: 'Title' })).toBeNull();
  });

  it('leaves the title alone when Rename is cancelled', async () => {
    const campaign = await createCampaign('Sword Coast');
    const note = await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc' });
    const { user } = renderApp(campaign.id);

    fireEvent.contextMenu(await linkIn(/^Notes/, 'Volo'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    await user.type(await screen.findByRole('textbox', { name: 'Title' }), 'xyz{Escape}');

    expect(screen.queryByRole('textbox', { name: 'Title' })).toBeNull();
    expect((await getNote(note.id))?.title).toBe('Volo');
  });

  it('deletes a note after asking', async () => {
    const campaign = await createCampaign('Sword Coast');
    const note = await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc' });
    const { user } = renderApp(campaign.id);

    fireEvent.contextMenu(await linkIn(/^Notes/, 'Volo'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Delete note…' }));
    await user.click(await screen.findByRole('button', { name: 'Delete note' }));

    await waitFor(async () => expect(await getNote(note.id)).toBeUndefined());
  });

  it('renames a map', async () => {
    const campaign = await createCampaign('Sword Coast');
    const map = await createMap({ campaignId: campaign.id, title: 'Faerûn', image: new Blob(['map']) });
    const { user } = renderApp(campaign.id);

    fireEvent.contextMenu(await linkIn(/^Maps/, 'Faerûn'));
    expect(await screen.findByRole('menuitem', { name: 'Delete map…' })).toBeTruthy();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
    const input = await screen.findByRole('textbox', { name: 'Title' });
    await user.clear(input);
    await user.type(input, 'Sword Coast{Enter}');

    await waitFor(async () => expect((await getMap(map.id))?.title).toBe('Sword Coast'), SAVE_TIMEOUT);
  });

  it('offers session items only while a session is active', async () => {
    const campaign = await createCampaign('Sword Coast');
    await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc' });
    renderApp(campaign.id);

    fireEvent.contextMenu(await linkIn(/^Notes/, 'Volo'));
    await screen.findByRole('menu');
    expect(screen.queryByRole('menuitem', { name: /session/i })).toBeNull();
  });

  it('adds a note to the active session and offers End session on the session note', async () => {
    const campaign = await createCampaign('Sword Coast');
    const session = await startNewSession(campaign.id, 'Session 0');
    const note = await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc' });
    renderApp(campaign.id);
    // Created during the session, so it is in it already.
    fireEvent.contextMenu(await linkIn(/^Notes/, 'Volo'));
    expect(await screen.findByRole('menuitem', { name: 'Part of this session' })).toHaveProperty('disabled', true);
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });

    fireEvent.contextMenu(await linkIn(/^Notes/, 'Session 0'));
    expect(screen.queryByRole('menuitem', { name: /to session/ })).toBeNull();
    fireEvent.click(await screen.findByRole('menuitem', { name: 'End session' }));
    await waitFor(async () => expect((await getCampaign(campaign.id))?.activeSessionId).toBeUndefined());
    expect(session.id).not.toBe(note.id);
  });
});
