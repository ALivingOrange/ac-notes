// @vitest-environment jsdom
// "New map from area" cuts a part of a drawn map out into a map of its own.

import { Blob as NodeBlob } from 'node:buffer';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCampaign } from '../../db/campaigns';
import { getMapImage, listMaps, createMap } from '../../db/maps';
import { createNote } from '../../db/notes';
import { createPin, listPinsForMap } from '../../db/pins';
import { drawingToBlob, emptyDrawing, parseDrawingSvg } from '../../lib/drawing';
import { renderApp } from '../../test/renderApp';

// jsdom's Blob loses its type and methods in the fake IndexedDB, so a stored drawing would never read back as one.
vi.stubGlobal('Blob', NodeBlob);

/** The overlay is 800 x 500 on screen, so one screen pixel is two pixels of the 1600 x 1000 drawing. Other elements stay empty, as in jsdom. */
beforeEach(() => {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.classList.contains('map-area-overlay') ? new DOMRect(0, 0, 800, 500) : new DOMRect();
  });
  Element.prototype.setPointerCapture ??= () => undefined;
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** Drags on `element` from one screen point to another, as a mouse would. */
function drag(element: Element, from: [number, number], to: [number, number]) {
  const send = (type: string, [clientX, clientY]: [number, number]) =>
    fireEvent(element, new MouseEvent(type, { bubbles: true, button: 0, clientX, clientY }));
  send('pointerdown', from);
  send('pointermove', to);
  send('pointerup', to);
}

const rect = { kind: 'rect' as const, style: 'forest' as const, width: 200, height: 200 };

async function setUpDrawnMap() {
  const campaign = await createCampaign('Sword Coast');
  const drawing = {
    ...emptyDrawing(),
    shapes: [
      { ...rect, x: 100, y: 100 }, // inside the area dragged below
      { ...rect, x: 1200, y: 700 }, // far outside it
    ],
  };
  const map = await createMap({ campaignId: campaign.id, title: 'Isles', image: drawingToBlob(drawing) });
  const inside = await createNote({ campaignId: campaign.id, title: 'Inside', template: 'blank' });
  const outside = await createNote({ campaignId: campaign.id, title: 'Outside', template: 'blank' });
  // Percentages of 1600 x 1000: (200, 200) and (1300, 800) pixels.
  await createPin({ mapId: map.id, x: 12.5, y: 20, target: { kind: 'note', id: inside.id }, label: 'In' });
  await createPin({ mapId: map.id, x: 81.25, y: 80, target: { kind: 'note', id: outside.id } });
  return { campaign, map, inside };
}

describe('MapFromAreaDialog', () => {
  it('makes a map of the shapes inside the box, pins it on the parent, and copies the pins inside', async () => {
    const { campaign, map, inside } = await setUpDrawnMap();
    const { user } = renderApp(campaign.id, `#/map/${map.id}`);

    // The first render in this file loads the map page for the first time, which can take over findBy's
    // default 1 s while the whole suite runs.
    await user.click(await screen.findByRole('button', { name: 'New map from area' }, { timeout: 5000 }));
    // Screen (25,25)-(175,175) is drawing (50,50)-(350,350).
    drag(screen.getByLabelText('Drag a box over the part to zoom in on'), [25, 25], [175, 175]);
    expect(await screen.findByRole('checkbox', { name: 'Copy the pin in this area to the new map' })).toBeTruthy();
    await user.type(screen.getByRole('textbox', { name: 'Title' }), 'Isle of Pines');
    await user.click(screen.getByRole('button', { name: 'Create map' }));

    await waitFor(async () => expect(await listMaps(campaign.id)).toHaveLength(2));
    const child = (await listMaps(campaign.id)).find((m) => m.title === 'Isle of Pines')!;
    const image = parseDrawingSvg(await (await getMapImage(child.id))!.text())!;
    expect(image.shapes).toHaveLength(1);
    expect(image.shapes[0]).toMatchObject({ kind: 'rect', style: 'forest' });

    const onParent = await listPinsForMap(map.id);
    const toChild = onParent.find((pin) => pin.target.kind === 'map' && pin.target.id === child.id)!;
    expect(toChild.x).toBeCloseTo((200 / 1600) * 100); // the box's center, (200, 200)
    expect(toChild.y).toBeCloseTo((200 / 1000) * 100);

    const copied = await listPinsForMap(child.id);
    expect(copied).toHaveLength(1);
    expect(copied[0]).toMatchObject({ target: { kind: 'note', id: inside.id }, label: 'In' });
  });

  it('shows no button on a map made from an uploaded image', async () => {
    const campaign = await createCampaign('Sword Coast');
    const image = new Blob(['<svg xmlns="http://www.w3.org/2000/svg"/>'], { type: 'image/svg+xml' });
    const map = await createMap({ campaignId: campaign.id, title: 'Faerûn', image });
    renderApp(campaign.id, `#/map/${map.id}`);

    await screen.findByRole('textbox', { name: 'Map title' });
    expect(screen.queryByRole('button', { name: 'New map from area' })).toBeNull();
  });

  it('keeps Create map disabled until a big enough box is dragged', async () => {
    const { campaign, map } = await setUpDrawnMap();
    const { user } = renderApp(campaign.id, `#/map/${map.id}`);

    await user.click(await screen.findByRole('button', { name: 'New map from area' }));
    const create = screen.getByRole('button', { name: 'Create map' });
    expect(create).toHaveProperty('disabled', true);
    expect(screen.getByText('No area chosen yet.')).toBeTruthy();

    const overlay = screen.getByLabelText('Drag a box over the part to zoom in on');
    drag(overlay, [100, 100], [110, 110]); // 20 drawing pixels
    expect(await screen.findByText('That box is too small. Drag a bigger one.')).toBeTruthy();
    expect(create).toHaveProperty('disabled', true);

    drag(overlay, [100, 100], [200, 200]);
    await waitFor(() => expect(create).toHaveProperty('disabled', false));
  });
});
