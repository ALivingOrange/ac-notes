// @vitest-environment jsdom
// The map title autosaves (invariant 6).

import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createCampaign } from '../../db/campaigns';
import { createMap, getMap } from '../../db/maps';
import { createNote, getNote, listNotes } from '../../db/notes';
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

  const svg = () => new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>'], { type: 'image/svg+xml' });

  it('offers only locations when choosing the map location, even on an exact title match', async () => {
    const campaign = await createCampaign('Sword Coast');
    const map = await createMap({ campaignId: campaign.id, title: 'Neverwinter map', image: svg() });
    await createNote({ campaignId: campaign.id, title: 'Neverwinter', template: 'npc' });
    const city = await createNote({ campaignId: campaign.id, title: 'Neverwinter', template: 'location' });
    const { user } = renderApp(campaign.id, `#/map/${map.id}`);

    const box = await screen.findByRole('combobox', { name: /None\. Set as map of location note/ });
    await user.type(box, 'Neverwinter');
    const options = within(await screen.findByRole('listbox')).getAllByRole('option');
    expect(options).toHaveLength(1);
    expect(options[0]?.textContent).not.toContain('New note');
    await user.click(options[0]!);

    await waitFor(async () => expect((await getNote(city.id))?.fields.regionMap).toEqual({ kind: 'map', id: map.id }));
    const panel = screen.getByRole('complementary', { name: 'Map details' });
    expect(await within(panel).findByTitle('Open this note')).toBeTruthy();
  });

  it('creates a location for a new name, even if another template has that title', async () => {
    const campaign = await createCampaign('Sword Coast');
    const map = await createMap({ campaignId: campaign.id, title: 'Map', image: svg() });
    await createNote({ campaignId: campaign.id, title: 'Phandalin', template: 'npc' });
    const { user } = renderApp(campaign.id, `#/map/${map.id}`);

    const box = await screen.findByRole('combobox', { name: /None\. Set as map of location note/ });
    await user.type(box, 'Phandalin');
    await within(await screen.findByRole('listbox')).findByRole('option', { name: /New note/ });
    await user.keyboard('{Enter}');

    await waitFor(async () => {
      const created = (await listNotes(campaign.id)).filter((n) => n.template === 'location');
      expect(created).toHaveLength(1);
      expect(created[0]?.title).toBe('Phandalin');
      expect(created[0]?.fields.regionMap).toEqual({ kind: 'map', id: map.id });
    });
  });

  it('asks before taking a location from another map, and changes nothing on cancel', async () => {
    const campaign = await createCampaign('Sword Coast');
    const map = await createMap({ campaignId: campaign.id, title: 'Map', image: svg() });
    const other = await createMap({ campaignId: campaign.id, title: 'Old map', image: svg() });
    const city = await createNote({
      campaignId: campaign.id,
      title: 'Neverwinter',
      template: 'location',
      fields: { regionMap: { kind: 'map', id: other.id } },
    });
    const { user } = renderApp(campaign.id, `#/map/${map.id}`);

    const box = await screen.findByRole('combobox', { name: /None\. Set as map of location note/ });
    await user.type(box, 'Neverwinter');
    await user.click(within(await screen.findByRole('listbox')).getByRole('option'));

    expect(await screen.findByText('Make this the Region map of “Neverwinter”?')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect((await getNote(city.id))?.fields.regionMap).toEqual({ kind: 'map', id: other.id });
  });
});
