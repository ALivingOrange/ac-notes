import { describe, expect, it } from 'vitest';
import { CAMPAIGN_HREF, mapHref, noteHref, parseRoute, SETTINGS_HREF } from './routes';

describe('routes', () => {
  it('round-trips note and map links', () => {
    expect(parseRoute(noteHref('a b/c'))).toEqual({ page: 'note', noteId: 'a b/c' });
    expect(parseRoute(mapHref('a b/c'))).toEqual({ page: 'map', mapId: 'a b/c' });
  });

  it('parses the campaign and settings pages', () => {
    expect(parseRoute(CAMPAIGN_HREF)).toEqual({ page: 'campaign' });
    expect(parseRoute(SETTINGS_HREF)).toEqual({ page: 'settings' });
  });

  it('parses the links in emails, keeping the token as written', () => {
    const token = 'kQ2m9XdA1b2C3d4E5f6G7h8J9k0MnPqRsTuVwXyZ_-0';
    expect(parseRoute(`#/verify-email/${token}`)).toEqual({ page: 'verifyEmail', token });
    expect(parseRoute(`#/reset-password/${token}`)).toEqual({ page: 'resetPassword', token });
    expect(parseRoute('#/reset-password/broken%E0%A4%A')).toEqual({ page: 'resetPassword', token: 'broken%E0%A4%A' });
  });

  it('treats anything else as home', () => {
    for (const hash of ['', '#/', '#/note/', '#/map', '#/maps/x', '#/map/x/y', '#/campaign/x', '#/settings/x', '#/tutorial/x', '#/verify-email/', '#/reset-password/', '#/backup-key/x']) {
      expect(parseRoute(hash)).toEqual({ page: 'home' });
    }
  });
});
