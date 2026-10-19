import { describe, expect, it } from 'vitest';
import { readConfig } from '../src/config.js';

const valid = {
  DATABASE_URL: 'postgres://localhost/ac_notes',
  SYNC_TOKEN: 'abcdef0123456789abcdef',
  CLIENT_ORIGIN: 'https://ac-notes.example',
};

describe('readConfig', () => {
  it('reads the settings, with a default port', () => {
    expect(readConfig(valid)).toEqual({
      port: 8787,
      databaseUrl: 'postgres://localhost/ac_notes',
      syncToken: 'abcdef0123456789abcdef',
      clientOrigins: ['https://ac-notes.example'],
    });
    expect(readConfig({ ...valid, PORT: '10000' }).port).toBe(10000);
  });

  it('accepts several origins and drops trailing slashes', () => {
    const config = readConfig({ ...valid, CLIENT_ORIGIN: 'https://ac-notes.example/, http://localhost:5173' });
    expect(config.clientOrigins).toEqual(['https://ac-notes.example', 'http://localhost:5173']);
  });

  it('names every missing setting', () => {
    expect(() => readConfig({})).toThrow('Set these environment variables: DATABASE_URL, SYNC_TOKEN, CLIENT_ORIGIN.');
    expect(() => readConfig({ ...valid, SYNC_TOKEN: '  ' })).toThrow('SYNC_TOKEN');
  });

  it('accepts base64 tokens, like the ones Render generates', () => {
    const token = 'q83vEjRWeJq83vEjRWeJq83vEjRWeJq83vEjRWeJq80=';
    expect(readConfig({ ...valid, SYNC_TOKEN: token }).syncToken).toBe(token);
  });

  it('refuses short tokens, tokens that can’t go in a header, and bad ports', () => {
    expect(() => readConfig({ ...valid, SYNC_TOKEN: 'short' })).toThrow('at least 16');
    expect(() => readConfig({ ...valid, SYNC_TOKEN: 'has spaces in it, sadly' })).toThrow('at least 16');
    expect(() => readConfig({ ...valid, PORT: 'eighty' })).toThrow('PORT is not a port');
  });
});
