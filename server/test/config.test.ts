import { describe, expect, it } from 'vitest';
import { DEFAULT_LIMITS } from '../src/app.js';
import { R2_TOTAL_QUOTA_BYTES, readConfig } from '../src/config.js';

const valid = {
  DATABASE_URL: 'postgres://localhost/ac_notes',
  CLIENT_ORIGIN: 'https://ac-notes.example',
};

const MB = 1024 * 1024;

describe('readConfig', () => {
  it('reads the settings, with a default port and limits', () => {
    expect(readConfig(valid)).toEqual({
      port: 8787,
      databaseUrl: 'postgres://localhost/ac_notes',
      clientOrigins: ['https://ac-notes.example'],
      appUrl: 'https://ac-notes.example',
      email: undefined,
      limits: DEFAULT_LIMITS,
    });
    expect(readConfig({ ...valid, PORT: '10000' }).port).toBe(10000);
  });

  it('accepts several origins and drops trailing slashes', () => {
    const config = readConfig({ ...valid, CLIENT_ORIGIN: 'https://ac-notes.example/, http://localhost:5173' });
    expect(config.clientOrigins).toEqual(['https://ac-notes.example', 'http://localhost:5173']);
  });

  it('links emails to APP_URL, else to the first origin', () => {
    expect(readConfig({ ...valid, CLIENT_ORIGIN: 'https://a.example/, http://localhost:5173' }).appUrl).toBe(
      'https://a.example',
    );
    expect(readConfig({ ...valid, APP_URL: 'https://notes.example/' }).appUrl).toBe('https://notes.example');
  });

  it('sends email through the relay only when it has a URL and a secret', () => {
    const url = 'https://script.google.com/macros/s/abc/exec';
    expect(readConfig({ ...valid, EMAIL_RELAY_URL: url, EMAIL_RELAY_SECRET: 's3cret' }).email).toEqual({
      relayUrl: url,
      relaySecret: 's3cret',
    });
    expect(() => readConfig({ ...valid, EMAIL_RELAY_URL: url })).toThrow('Set EMAIL_RELAY_SECRET');
    expect(readConfig({ ...valid, EMAIL_RELAY_SECRET: 's3cret' }).email).toBeUndefined();
  });

  it('refuses to start in production without a relay, so reset links never land in the logs', () => {
    const url = 'https://script.google.com/macros/s/abc/exec';
    expect(() => readConfig({ ...valid, NODE_ENV: 'production' })).toThrow('EMAIL_RELAY_URL');
    const config = readConfig({ ...valid, NODE_ENV: 'production', EMAIL_RELAY_URL: url, EMAIL_RELAY_SECRET: 's' });
    expect(config.email?.relayUrl).toBe(url);
  });

  it('names every missing setting', () => {
    expect(() => readConfig({})).toThrow('Set these environment variables: DATABASE_URL, CLIENT_ORIGIN.');
    expect(() => readConfig({ ...valid, CLIENT_ORIGIN: '  ' })).toThrow('CLIENT_ORIGIN');
  });

  it('no longer needs SYNC_TOKEN, and ignores it if it is still set', () => {
    expect(readConfig({ ...valid, SYNC_TOKEN: 'left-over-token' })).not.toHaveProperty('syncToken');
  });

  it('reads optional limits', () => {
    const config = readConfig({
      ...valid,
      OWNER_QUOTA_MB: '20',
      TOTAL_QUOTA_MB: '0.5',
      OWNER_RECORDS_QUOTA_MB: '2.5',
      RECORDS_QUOTA_MB: '300',
      SIGNUPS_PER_HOUR: '5',
      EMAILS_PER_DAY: '50',
      FREE_SLOTS: '7',
    });
    expect(config.limits).toEqual({
      ownerQuotaBytes: 20 * MB,
      totalQuotaBytes: 0.5 * MB,
      ownerRecordsQuotaBytes: 2.5 * MB,
      recordsQuotaBytes: 300 * MB,
      signupsPerHour: 5,
      emailsPerDay: 50,
      freeSlots: 7,
      transfersAtOnce: DEFAULT_LIMITS.transfersAtOnce,
    });
  });

  it('gives each account 40 MB, and as many slots as the server has room for', () => {
    expect(DEFAULT_LIMITS).toMatchObject({
      ownerQuotaBytes: 40 * MB,
      totalQuotaBytes: 400 * MB,
      ownerRecordsQuotaBytes: 10 * MB,
      recordsQuotaBytes: 400 * MB,
      freeSlots: 10,
    });
    expect(readConfig(valid).limits.freeSlots).toBe(10);
    expect(readConfig({ ...valid, OWNER_QUOTA_MB: '30' }).limits.freeSlots).toBe(13); // 400 / 30, rounded down
    expect(readConfig({ ...valid, TOTAL_QUOTA_MB: '1000', OWNER_QUOTA_MB: '100' }).limits.freeSlots).toBe(10);
    // Never none, so a small test server still backs up.
    expect(readConfig({ ...valid, TOTAL_QUOTA_MB: '10' }).limits.freeSlots).toBe(1);
  });

  it('reads the R2 settings, which raise the server-wide cap', () => {
    const r2 = {
      R2_ACCOUNT_ID: 'acct',
      R2_ACCESS_KEY_ID: 'AKID',
      R2_SECRET_ACCESS_KEY: ' secret ',
      R2_BUCKET: 'ac-notes-images',
    };
    const config = readConfig({ ...valid, ...r2 });
    expect(config.r2).toEqual({
      accountId: 'acct',
      accessKeyId: 'AKID',
      secretAccessKey: 'secret',
      bucket: 'ac-notes-images',
    });
    expect(config.limits.totalQuotaBytes).toBe(R2_TOTAL_QUOTA_BYTES);
    // Records stay in Postgres, so their cap doesn't grow with R2.
    expect(config.limits.recordsQuotaBytes).toBe(400 * MB);
    expect(config.limits.freeSlots).toBe(200);
    expect(readConfig({ ...valid, ...r2, FREE_SLOTS: '250' }).limits.freeSlots).toBe(250);
    expect(readConfig({ ...valid, ...r2, TOTAL_QUOTA_MB: '50' }).limits.totalQuotaBytes).toBe(50 * MB);
    expect(readConfig(valid)).not.toHaveProperty('r2');
  });

  it('refuses some R2 settings without the others', () => {
    expect(() => readConfig({ ...valid, R2_BUCKET: 'images', R2_ACCOUNT_ID: 'acct' })).toThrow(
      'To keep images in R2, also set R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY (or unset all R2_ settings).',
    );
  });

  it('refuses bad ports and limits', () => {
    expect(() => readConfig({ ...valid, PORT: 'eighty' })).toThrow('PORT is not a port');
    expect(() => readConfig({ ...valid, OWNER_QUOTA_MB: '-1' })).toThrow('OWNER_QUOTA_MB must be a positive number');
    expect(() => readConfig({ ...valid, TOTAL_QUOTA_MB: 'lots' })).toThrow('TOTAL_QUOTA_MB');
    expect(() => readConfig({ ...valid, SIGNUPS_PER_HOUR: '2.5' })).toThrow(
      'SIGNUPS_PER_HOUR must be a positive whole number',
    );
    expect(() => readConfig({ ...valid, FREE_SLOTS: '0' })).toThrow('FREE_SLOTS must be a positive whole number');
    expect(() => readConfig({ ...valid, FREE_SLOTS: '1.5' })).toThrow('FREE_SLOTS must be a positive whole number');
    expect(() => readConfig({ ...valid, RECORDS_QUOTA_MB: 'none' })).toThrow(
      'RECORDS_QUOTA_MB must be a positive number',
    );
    expect(() => readConfig({ ...valid, OWNER_RECORDS_QUOTA_MB: '-5' })).toThrow(
      'OWNER_RECORDS_QUOTA_MB must be a positive number',
    );
  });
});
