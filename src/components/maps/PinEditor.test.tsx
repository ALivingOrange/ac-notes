// @vitest-environment jsdom
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createCampaign } from '../../db/campaigns';
import { createMap } from '../../db/maps';
import { createNote } from '../../db/notes';
import { createPin, getPin } from '../../db/pins';
import type { Pin } from '../../db/schema';
import { renderWithUser, SAVE_TIMEOUT } from '../../test/renderApp';
import { isBrokenPin, PinEditor } from './PinEditor';

function urlPin(url: string): Pin {
  return { id: 'pin', mapId: 'map', x: 50, y: 50, target: { kind: 'url', url } };
}

describe('isBrokenPin', () => {
  const titleOf = (target: { id: string }) => (target.id === 'known' ? 'Known' : undefined);

  it('breaks a pin to a missing record, not one to a record that exists', () => {
    const pin = (id: string): Pin => ({ ...urlPin(''), target: { kind: 'note', id } });
    expect(isBrokenPin(pin('known'), titleOf)).toBe(false);
    expect(isBrokenPin(pin('gone'), titleOf)).toBe(true);
  });

  it('breaks a web-link pin only if it isn’t http(s), so it can’t be opened', () => {
    expect(isBrokenPin(urlPin('https://example.com'), titleOf)).toBe(false);
    expect(isBrokenPin(urlPin('javascript:alert(1)'), titleOf)).toBe(true);
    expect(isBrokenPin(urlPin('data:text/html,hi'), titleOf)).toBe(true);
  });
});

describe('PinEditor', () => {
  it('autosaves the label after a pause in typing, and clears it when emptied', async () => {
    const campaign = await createCampaign('Sword Coast');
    const map = await createMap({ campaignId: campaign.id, title: 'Faerûn', image: new Blob(['map']) });
    const city = await createNote({ campaignId: campaign.id, title: 'Waterdeep', template: 'location' });
    const pin = await createPin({ mapId: map.id, x: 40, y: 60, target: { kind: 'note', id: city.id } });
    const reject = () => Promise.reject(new Error('not used'));
    const { user } = renderWithUser(
      <PinEditor
        pin={pin}
        titleOf={(target) => (target.id === city.id ? city.title : undefined)}
        targetOptions={[]}
        onCreateNote={reject}
        onCreateMap={() => undefined}
        onOpen={() => undefined}
        onDeleted={() => undefined}
        onClose={() => undefined}
      />,
    );

    const label = screen.getByRole('textbox', { name: 'Label' });
    await user.type(label, '  City of Splendors ');
    expect((await getPin(pin.id))?.label).toBeUndefined();
    await waitFor(async () => expect((await getPin(pin.id))?.label).toBe('City of Splendors'), SAVE_TIMEOUT);

    await user.clear(label);
    await waitFor(async () => expect((await getPin(pin.id))?.label).toBeUndefined(), SAVE_TIMEOUT);
    expect(await getPin(pin.id)).toMatchObject({ x: 40, y: 60, target: { kind: 'note', id: city.id } });
  });

  it('can delete a broken pin straight from the target search', async () => {
    const campaign = await createCampaign('Sword Coast');
    const map = await createMap({ campaignId: campaign.id, title: 'Faerûn', image: new Blob(['map']) });
    const pin = await createPin({ mapId: map.id, x: 40, y: 60, target: { kind: 'map', id: 'gone' } });
    const deleted: Pin[] = [];
    let closed = false;
    const { user } = renderWithUser(
      <PinEditor
        pin={pin}
        titleOf={() => undefined}
        targetOptions={[]}
        onCreateNote={() => Promise.reject(new Error('not used'))}
        onCreateMap={() => undefined}
        onOpen={() => undefined}
        onDeleted={(pin) => deleted.push(pin)}
        onClose={() => (closed = true)}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Delete pin' }));
    await waitFor(() => expect(closed).toBe(true));
    expect(await getPin(pin.id)).toBeUndefined();
    expect(deleted.map((p) => p.id)).toEqual([pin.id]);
  });
});
