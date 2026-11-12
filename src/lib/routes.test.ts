import { describe, expect, it } from 'vitest';
import {
  afterDeleteTarget,
  CAMPAIGN_HREF,
  mapHref,
  noteHref,
  ONLINE_BACKUP_HREF,
  parseRoute,
  REPORT_BUG_HREF,
  SETTINGS_HREF,
} from './routes';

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

  it('parses the link to the Online backup section of the campaign page', () => {
    expect(parseRoute(ONLINE_BACKUP_HREF)).toStrictEqual({ page: 'campaign', section: 'onlineBackup' });
    expect(parseRoute(CAMPAIGN_HREF)).toStrictEqual({ page: 'campaign' });
  });

  it('parses the links in emails, keeping the token as written', () => {
    const token = 'kQ2m9XdA1b2C3d4E5f6G7h8J9k0MnPqRsTuVwXyZ_-0';
    expect(parseRoute(`#/verify-email/${token}`)).toEqual({ page: 'verifyEmail', token });
    expect(parseRoute(`#/reset-password/${token}`)).toEqual({ page: 'resetPassword', token });
    expect(parseRoute('#/reset-password/broken%E0%A4%A')).toEqual({ page: 'resetPassword', token: 'broken%E0%A4%A' });
  });

  it('treats anything else as home', () => {
    for (const hash of [
      '',
      '#/',
      '#/note/',
      '#/map',
      '#/maps/x',
      '#/map/x/y',
      '#/campaign/x',
      '#/settings/x',
      '#/tutorial/x',
      '#/backup-key/',
    ]) {
      expect(parseRoute(hash)).toEqual({ page: 'home' });
    }
  });

  describe('afterDeleteTarget', () => {
    it('goes back to a page in the app', () => {
      expect(afterDeleteTarget(mapHref('m1'), 'n1')).toBe('back');
      expect(afterDeleteTarget(noteHref('n2'), 'n1')).toBe('back');
      expect(afterDeleteTarget(CAMPAIGN_HREF, 'n1')).toBe('back');
      expect(afterDeleteTarget('#/', 'n1')).toBe('back');
      expect(afterDeleteTarget('', 'n1')).toBe('back'); // the app opened with no hash
    });

    it('goes home when the page before is outside the app or unknown', () => {
      expect(afterDeleteTarget(undefined, 'n1')).toBe('home');
      expect(afterDeleteTarget(null, 'n1')).toBe('home');
    });

    it('never goes back to the deleted note itself', () => {
      expect(afterDeleteTarget(noteHref('n1'), 'n1')).toBe('home');
    });

    it('never goes back to an emailed link', () => {
      expect(afterDeleteTarget('#/verify-email/abc', 'n1')).toBe('home');
      expect(afterDeleteTarget('#/reset-password/abc', 'n1')).toBe('home');
    });
  });
});
