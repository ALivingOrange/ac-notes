import { describe, expect, it } from 'vitest';
import { listCampaigns } from '../db/campaigns';
import { getAllLinks, rebuildLinkIndex } from '../db/linkIndex';
import { getMapContext, getMapImage, listMaps } from '../db/maps';
import { listNotes } from '../db/notes';
import { listPinsForMap } from '../db/pins';
import { isLinkRef, type LinkRef } from '../db/schema';
import { parseBody } from '../lib/wikilinks';
import { createSampleCampaign, SAMPLE_CAMPAIGN_NAME } from './seed';

describe('sample campaign', () => {
  it('nests seven maps, each zooming out to the one above it', async () => {
    const campaign = await createSampleCampaign();
    const maps = await listMaps(campaign.id);
    const byTitle = new Map(maps.map((map) => [map.title, map]));
    const cellar = byTitle.get('The Flooded Cellar');
    if (!cellar) throw new Error('expected the cellar map');

    const context = await getMapContext(cellar.id);
    expect(context?.ancestors.map((map) => map.title)).toEqual([
      'Ystra',
      'Aldmere',
      'Calder',
      'The Emberreach',
      'Port Vell',
      'The Drowned Lantern',
    ]);
    expect(context?.parentPin?.target).toEqual({ kind: 'map', id: cellar.id });
    for (const map of maps) {
      expect((await getMapImage(map.id))?.type).toBe('image/svg+xml');
    }
  });

  it('links only to records that exist, except one broken link left for the demo', async () => {
    const campaign = await createSampleCampaign();
    const notes = await listNotes(campaign.id);
    const maps = await listMaps(campaign.id);
    const exists = (target: LinkRef) =>
      target.kind === 'note' ? notes.some((n) => n.id === target.id) : maps.some((m) => m.id === target.id);

    const brokenTitles: string[] = [];
    for (const note of notes) {
      for (const segment of parseBody(note.body)) {
        if (segment.type === 'idLink') expect(exists({ kind: 'note', id: segment.id })).toBe(true);
        if (segment.type === 'titleLink') brokenTitles.push(segment.title);
      }
      for (const value of Object.values(note.fields)) {
        if (isLinkRef(value)) expect(exists(value)).toBe(true);
      }
    }
    for (const map of maps) {
      for (const pin of await listPinsForMap(map.id)) {
        expect(isLinkRef(pin.target) && exists(pin.target)).toBe(true);
      }
    }
    expect(brokenTitles).toEqual(['The Sunken Bell']);
    expect(new Set(notes.map((note) => note.template))).toEqual(
      new Set(['npc', 'location', 'faction', 'item', 'session', 'blank']),
    );
  });

  it('makes a separate copy each time, with an index that matches a full rebuild', async () => {
    const first = await createSampleCampaign();
    const second = await createSampleCampaign();
    expect(first.id).not.toBe(second.id);
    expect((await listCampaigns()).map((campaign) => campaign.name)).toEqual([
      SAMPLE_CAMPAIGN_NAME,
      SAMPLE_CAMPAIGN_NAME,
    ]);
    expect((await listNotes(first.id)).length).toBe((await listNotes(second.id)).length);

    const links = await getAllLinks();
    await rebuildLinkIndex();
    expect(await getAllLinks()).toEqual(links);
  });
});
