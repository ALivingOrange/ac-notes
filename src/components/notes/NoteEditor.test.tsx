// @vitest-environment jsdom
// The note editor from start to finish (invariant 6): typing autosaves after
// a pause, renames show everywhere, and an empty note left behind is deleted.

import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createCampaign } from '../../db/campaigns';
import { addNoteImage } from '../../db/images';
import { createNote, getNote } from '../../db/notes';
import { goTo, renderApp, SAVE_TIMEOUT } from '../../test/renderApp';

/** The body's textarea (in Write mode). */
function bodyTextarea(): HTMLElement {
  const textarea = document.getElementById('note-body');
  if (!textarea) throw new Error('The body isn’t in Write mode');
  return textarea;
}

describe('NoteEditor', () => {
  it('autosaves the title and body after a pause in typing', async () => {
    const campaign = await createCampaign('Sword Coast');
    const city = await createNote({ campaignId: campaign.id, title: 'Waterdeep', template: 'location' });
    const note = await createNote({ campaignId: campaign.id, title: '', template: 'npc' });
    const { user } = renderApp(campaign.id, `#/note/${note.id}`);

    await user.type(await screen.findByRole('textbox', { name: 'Title' }), 'Volo');
    // `[` starts a key name in user-event, so `[[[[` types `[[`.
    await user.type(bodyTextarea(), 'Met in [[[[Waterdeep]]');

    // Nothing is written while typing goes on…
    expect((await getNote(note.id))?.title).toBe('');
    // …and everything is once it pauses, with the link stored by id.
    await waitFor(async () => {
      const stored = await getNote(note.id);
      expect(stored?.title).toBe('Volo');
      expect(stored?.body).toBe(`Met in [[id:${city.id}]]`);
    }, SAVE_TIMEOUT);
    expect(await screen.findByText('Saved')).toBeTruthy();
  });

  it('shows a renamed note’s new title in links to it', async () => {
    const campaign = await createCampaign('Sword Coast');
    const city = await createNote({ campaignId: campaign.id, title: 'Waterdeep', template: 'location' });
    const npc = await createNote({
      campaignId: campaign.id,
      title: 'Volo',
      template: 'npc',
      body: `Lives in [[id:${city.id}]].`,
    });
    const { user } = renderApp(campaign.id, `#/note/${city.id}`);

    const title = await screen.findByRole('textbox', { name: 'Title' });
    await user.clear(title);
    await user.type(title, 'City of Splendors');
    await waitFor(async () => expect((await getNote(city.id))?.title).toBe('City of Splendors'), SAVE_TIMEOUT);

    goTo(`#/note/${npc.id}`);
    await screen.findByDisplayValue('Volo');
    const body = screen.getByRole('region', { name: 'Body' });
    const link = await within(body).findByRole('link', { name: 'City of Splendors' });
    expect(link.getAttribute('href')).toBe(`#/note/${city.id}`);
  });

  it('deletes a new note that is left with nothing in it', async () => {
    const campaign = await createCampaign('Sword Coast');
    const empty = await createNote({ campaignId: campaign.id, title: '', template: 'blank' });
    const kept = await createNote({ campaignId: campaign.id, title: '', template: 'blank' });
    const { user } = renderApp(campaign.id, `#/note/${empty.id}`);
    await screen.findByRole('textbox', { name: 'Title' });

    goTo(`#/note/${kept.id}`);
    await waitFor(async () => expect(await getNote(empty.id)).toBeUndefined(), SAVE_TIMEOUT);

    // A note with something typed in it stays, even if leaving comes before the autosave.
    await user.type(await screen.findByRole('textbox', { name: 'Title' }), 'Harbor');
    goTo('#/');
    await waitFor(async () => expect((await getNote(kept.id))?.title).toBe('Harbor'), SAVE_TIMEOUT);
  });

  it('removes a note’s main image, and saves that', async () => {
    const campaign = await createCampaign('Sword Coast');
    const image = await addNoteImage(campaign.id, new Blob(['png'], { type: 'image/png' }));
    const note = await createNote({
      campaignId: campaign.id,
      title: 'Volo',
      template: 'npc',
      fields: { status: 'Alive', mainImage: image },
    });
    const { user } = renderApp(campaign.id, `#/note/${note.id}`);

    expect(await screen.findByRole('button', { name: 'Change…' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Remove' }));

    expect(await screen.findByRole('button', { name: 'Set main image…' })).toBeTruthy();
    await waitFor(async () => expect((await getNote(note.id))?.fields).toEqual({ status: 'Alive' }), SAVE_TIMEOUT);
  });
});
