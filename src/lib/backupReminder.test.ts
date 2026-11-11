import { describe, expect, it } from 'vitest';
import { describeLastBackup } from './backupReminder';

/** A local time in November 2026, so the tests work in any time zone. */
function local(day: number, hour: number): Date {
  return new Date(2026, 10, day, hour);
}

describe('describeLastBackup', () => {
  const now = local(20, 9);

  it('says when nothing was ever backed up', () => {
    expect(describeLastBackup(undefined, now)).toEqual({ text: 'Never backed up', stale: true });
    expect(describeLastBackup('not a time', now)).toEqual({ text: 'Never backed up', stale: true });
  });

  it('counts calendar days', () => {
    expect(describeLastBackup(local(20, 1).toISOString(), now)).toEqual({ text: 'Backed up today', stale: false });
    expect(describeLastBackup(local(19, 23).toISOString(), now)).toEqual({
      text: 'Last backed up yesterday',
      stale: false,
    });
    expect(describeLastBackup(local(8, 12).toISOString(), now).text).toBe('Last backed up 12 days ago');
  });

  it('stands out after more than a week', () => {
    expect(describeLastBackup(local(13, 9).toISOString(), now)).toEqual({
      text: 'Last backed up 7 days ago',
      stale: false,
    });
    expect(describeLastBackup(local(12, 9).toISOString(), now)).toEqual({
      text: 'Last backed up 8 days ago',
      stale: true,
    });
  });

  it('counts a time in the future as today', () => {
    expect(describeLastBackup(local(22, 9).toISOString(), now).text).toBe('Backed up today');
  });

  it('counts across the end of a month', () => {
    expect(describeLastBackup(new Date(2026, 9, 31, 12).toISOString(), local(2, 9)).text).toBe(
      'Last backed up 2 days ago',
    );
  });
});
