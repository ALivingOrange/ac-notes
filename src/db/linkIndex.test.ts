import { describe, expect, it } from 'vitest';
import {
  clearLinkIndex,
  deleteLinksForSource,
  getAllLinks,
  getBacklinks,
  getOutgoingLinks,
  setLinksForSource,
} from './linkIndex';

describe('linkIndex repository', () => {
  it("replaces a source's links instead of appending, and stores each link once", async () => {
    await setLinksForSource('note', 'tavern', [
      { targetKind: 'note', targetId: 'durnan', via: 'wikilink' },
      { targetKind: 'note', targetId: 'durnan', via: 'wikilink' },
      { targetKind: 'map', targetId: 'city-map', via: 'field' },
    ]);
    expect(await getOutgoingLinks('note', 'tavern')).toHaveLength(2);

    await setLinksForSource('note', 'tavern', [{ targetKind: 'note', targetId: 'volo', via: 'wikilink' }]);
    expect(await getOutgoingLinks('note', 'tavern')).toEqual([
      { sourceKind: 'note', sourceId: 'tavern', targetKind: 'note', targetId: 'volo', via: 'wikilink' },
    ]);
    expect(await getBacklinks('note', 'durnan')).toEqual([]);
  });

  it('finds backlinks from every source and via, and keeps other sources intact', async () => {
    await setLinksForSource('note', 'tavern', [{ targetKind: 'note', targetId: 'durnan', via: 'wikilink' }]);
    await setLinksForSource('note', 'guild', [{ targetKind: 'note', targetId: 'durnan', via: 'field' }]);
    await setLinksForSource('map', 'city-map', [{ targetKind: 'note', targetId: 'durnan', via: 'pin' }]);

    const backlinks = await getBacklinks('note', 'durnan');
    expect(backlinks.map((link) => `${link.sourceKind}:${link.sourceId}:${link.via}`).sort()).toEqual([
      'map:city-map:pin',
      'note:guild:field',
      'note:tavern:wikilink',
    ]);

    await deleteLinksForSource('note', 'guild');
    expect(await getBacklinks('note', 'durnan')).toHaveLength(2);
    expect(await getAllLinks()).toHaveLength(2);

    await clearLinkIndex();
    expect(await getAllLinks()).toEqual([]);
  });
});
