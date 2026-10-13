import { describe, expect, it } from 'vitest';
import { CAMPAIGN_HREF, mapHref, noteHref, parseRoute } from './routes';

describe('routes', () => {
  it('round-trips note and map links', () => {
    expect(parseRoute(noteHref('a b/c'))).toEqual({ page: 'note', noteId: 'a b/c' });
    expect(parseRoute(mapHref('a b/c'))).toEqual({ page: 'map', mapId: 'a b/c' });
  });

  it('parses the campaign page', () => {
    expect(parseRoute(CAMPAIGN_HREF)).toEqual({ page: 'campaign' });
  });

  it('treats anything else as home', () => {
    for (const hash of ['', '#/', '#/note/', '#/map', '#/maps/x', '#/map/x/y', '#/campaign/x']) {
      expect(parseRoute(hash)).toEqual({ page: 'home' });
    }
  });
});
