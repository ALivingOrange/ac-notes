import { describe, expect, it } from 'vitest';
import { backupKeyHref, CAMPAIGN_HREF, mapHref, noteHref, parseRoute, REPORT_BUG_HREF, SETTINGS_HREF } from './routes';

describe('routes', () => {
  it('round-trips note and map links', () => {
    expect(parseRoute(noteHref('a b/c'))).toEqual({ page: 'note', noteId: 'a b/c' });
    expect(parseRoute(mapHref('a b/c'))).toEqual({ page: 'map', mapId: 'a b/c' });
  });

  it('parses the campaign, settings, and bug report pages', () => {
    expect(parseRoute(CAMPAIGN_HREF)).toEqual({ page: 'campaign' });
    expect(parseRoute(SETTINGS_HREF)).toEqual({ page: 'settings' });
    expect(parseRoute(REPORT_BUG_HREF)).toEqual({ page: 'reportBug' });
  });

  it('round-trips backup key links, keeping the key as written', () => {
    const key = '7KQ2-M9XD-A1B2-C3D4-E5F6-G7H8-J9K0-MNPQ';
    expect(backupKeyHref(key)).toBe(`#/backup-key/${key}`);
    expect(parseRoute(backupKeyHref(key))).toEqual({ page: 'backupKey', key });
    expect(parseRoute('#/backup-key/not%20a%20key')).toEqual({ page: 'backupKey', key: 'not a key' });
    expect(parseRoute('#/backup-key/broken%E0%A4%A')).toEqual({ page: 'backupKey', key: 'broken%E0%A4%A' });
  });

  it('treats anything else as home', () => {
    for (const hash of ['', '#/', '#/note/', '#/map', '#/maps/x', '#/map/x/y', '#/campaign/x', '#/settings/x', '#/tutorial/x', '#/backup-key/']) {
      expect(parseRoute(hash)).toEqual({ page: 'home' });
    }
  });
});
