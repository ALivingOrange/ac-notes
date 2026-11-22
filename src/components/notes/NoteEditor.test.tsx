// @vitest-environment jsdom
// The note editor from start to finish (invariant 6): typing autosaves after
// a pause, renames show everywhere, and an empty note left behind is deleted.

import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createCampaign } from '../../db/campaigns';
import { addNoteImage } from '../../db/images';
import { createNote, getNote, listNotes, updateNote } from '../../db/notes';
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

  it('searches a link field’s own templates, takes an exact misfit, and creates notes of the right template', async () => {
    const campaign = await createCampaign('Sword Coast');
    await createNote({ campaignId: campaign.id, title: 'Harpers', template: 'faction' });
    await createNote({ campaignId: campaign.id, title: 'Harper Hall', template: 'location' });
    const misfit = await createNote({ campaignId: campaign.id, title: 'Zhents', template: 'blank' });
    const npc = await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc' });
    const { user } = renderApp(campaign.id, `#/note/${npc.id}`);

    const faction = await screen.findByRole('combobox', { name: 'Faction' });
    await user.type(faction, 'harp');
    const listbox = await screen.findByRole('listbox');
    expect(within(listbox).getByText('Harpers')).toBeTruthy();
    expect(within(listbox).queryByText('Harper Hall')).toBeNull();

    // An exact name picks the note as it is, whatever its template.
    await user.clear(faction);
    await user.type(faction, 'zhents{Enter}');
    await waitFor(async () => {
      expect((await getNote(npc.id))?.fields.faction).toEqual({ kind: 'note', id: misfit.id });
    }, SAVE_TIMEOUT);
    expect((await getNote(misfit.id))?.template).toBe('blank');

    const location = screen.getByRole('combobox', { name: 'Location' });
    await user.type(location, 'Candlekeep');
    expect(await screen.findByText('Creates a location')).toBeTruthy();
    await user.keyboard('{Enter}');
    await waitFor(async () => {
      const created = (await listNotes(campaign.id)).find((note) => note.title === 'Candlekeep');
      expect(created?.template).toBe('location');
    });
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

  it('loads another window’s change quietly when nothing is unsaved here', async () => {
    const campaign = await createCampaign('Sword Coast');
    const note = await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc' });
    renderApp(campaign.id, `#/note/${note.id}`);
    await screen.findByDisplayValue('Volo');

    await updateNote(note.id, { title: 'Volothamp' });

    await screen.findByDisplayValue('Volothamp');
    expect(screen.queryByText('This note was changed in another window.')).toBeNull();
  });

  it('asks which version to keep when another window changed a note with unsaved edits', async () => {
    const campaign = await createCampaign('Sword Coast');
    const note = await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc' });
    const { user } = renderApp(campaign.id, `#/note/${note.id}`);
    const title = await screen.findByRole('textbox', { name: 'Title' });

    await user.type(title, ' the Writer');
    await updateNote(note.id, { title: 'Other window' });
    await screen.findByText('This note was changed in another window.');

    // Held: the typed edit is not saved over the other window's.
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect((await getNote(note.id))?.title).toBe('Other window');

    await user.click(screen.getByRole('button', { name: 'Keep mine' }));
    await waitFor(async () => expect((await getNote(note.id))?.title).toBe('Volo the Writer'), SAVE_TIMEOUT);
    expect(screen.queryByText('This note was changed in another window.')).toBeNull();

    await user.type(title, '!');
    await updateNote(note.id, { title: 'Again' });
    await screen.findByText('This note was changed in another window.');
    await user.click(screen.getByRole('button', { name: 'Use the other version' }));
    await screen.findByDisplayValue('Again');
    expect((await getNote(note.id))?.title).toBe('Again');
  });

  it('undoes deleting a note from the toast, and opens it again', async () => {
    const campaign = await createCampaign('Sword Coast');
    const note = await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc', body: 'Writer.' });
    const { user } = renderApp(campaign.id, `#/note/${note.id}`);

    await user.click(await screen.findByRole('button', { name: 'Delete' }));
    await user.click(await screen.findByRole('button', { name: 'Delete note' }));
    await waitFor(async () => expect(await getNote(note.id)).toBeUndefined());

    await user.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(async () => expect((await getNote(note.id))?.body).toBe('Writer.'));
    await screen.findByDisplayValue('Volo');
    expect(window.location.hash).toBe(`#/note/${note.id}`);
  });
});
