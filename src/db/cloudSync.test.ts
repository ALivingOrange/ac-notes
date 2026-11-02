import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lastBackupTime, loadSession, saveBackupTime, saveSession } from '../lib/cloudSettings';
import { preferenceStorageKey } from '../lib/preferences';
import { backupFromZip, exportCampaign, readCampaignBackup } from './backup';
import { createCampaign, deleteCampaign, getCampaign, renameCampaign } from './campaigns';
import {
  changePassword,
  CloudSyncError,
  deleteAccount,
  deleteCloudCampaign,
  getAccount,
  listCloudCampaigns,
  logIn,
  logOut,
  pullCampaign,
  pushCampaign,
  requestPasswordReset,
  resendVerification,
  resetPassword,
  signUp,
  verifyEmail,
  type CloudAccount,
  type CloudCampaign,
} from './cloudSync';
import { db } from './database';
import { getAllLinks } from './linkIndex';
import { createMap } from './maps';
import { createNote } from './notes';
import { createPin } from './pins';

const SERVER = 'https://sync.example';
const TOKEN = 'kQ2m9XdA1b2C3d4E5f6G7h8J9k0MnPqRsTuVwXyZ_-0';
const SESSION = { token: TOKEN, username: 'Volo', emailVerified: true };

/** localStorage for the session (Node has none). */
function memoryStorage(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  };
}

/** Replaces fetch with `answer`, and returns the mock to check what was sent. */
function mockFetch(answer: (url: string, init: RequestInit) => Response | Promise<Response>) {
  const fetchMock = vi.fn((url: string, init: RequestInit = {}) => Promise.resolve(answer(url, init)));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** Request number `index` that the mock received. */
function nthRequest(fetchMock: ReturnType<typeof mockFetch>, index: number) {
  const [url, init = {}] = fetchMock.mock.calls[index] ?? [];
  return { url: String(url), init, method: init.method ?? 'GET', headers: new Headers(init.headers) };
}

/** The one request the mock received. */
function sentRequest(fetchMock: ReturnType<typeof mockFetch>) {
  expect(fetchMock).toHaveBeenCalledTimes(1);
  return nthRequest(fetchMock, 0);
}

function account(overrides: Partial<CloudAccount> = {}): CloudAccount {
  return {
    username: 'Volo',
    email: 'volo@example.com',
    emailVerified: true,
    createdAt: '2026-10-13T18:00:00.000Z',
    usedBytes: 0,
    quotaBytes: 20 * 1024 * 1024,
    campaignCount: 0,
    ...overrides,
  };
}

/** The JSON body of a request. */
function bodyOf(request: ReturnType<typeof nthRequest>): unknown {
  return JSON.parse(String(request.init.body));
}

async function buildCampaign() {
  const campaign = await createCampaign('Waterdeep');
  const map = await createMap({
    campaignId: campaign.id,
    title: 'City',
    image: new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }),
  });
  const volo = await createNote({ campaignId: campaign.id, title: 'Volo', template: 'npc' });
  await createNote({
    campaignId: campaign.id,
    title: 'Session 1',
    template: 'session',
    body: `Met [[id:${volo.id}]].`,
  });
  await createPin({ mapId: map.id, x: 25, y: 75, target: { kind: 'note', id: volo.id } });
  return campaign;
}

function summary(overrides: Partial<CloudCampaign> = {}): CloudCampaign {
  return {
    id: crypto.randomUUID(),
    name: 'Waterdeep',
    exportedAt: '2026-10-13T18:04:00.000Z',
    updatedAt: '2026-10-13T18:04:01.000Z',
    sizeBytes: 1234,
    noteCount: 2,
    mapCount: 1,
    ...overrides,
  };
}

beforeEach(() => {
  vi.stubGlobal('localStorage', memoryStorage());
  vi.stubEnv('VITE_SYNC_URL', `${SERVER}/`);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('accounts', () => {
  it('sign up, and keep the session for later requests', async () => {
    const fetchMock = mockFetch(() => json({ token: TOKEN, account: account({ emailVerified: false }) }, 201));
    const form = { username: 'Volo', email: 'volo@example.com', password: 'correct horse battery' };

    expect(await signUp(form)).toEqual(account({ emailVerified: false }));
    expect(loadSession()).toEqual({ ...SESSION, emailVerified: false });

    const request = sentRequest(fetchMock);
    expect(request.url).toBe(`${SERVER}/api/accounts`);
    expect(request.method).toBe('POST');
    expect(request.headers.get('Content-Type')).toBe('application/json');
    expect(request.headers.get('Authorization')).toBeNull();
    expect(bodyOf(request)).toEqual(form);
  });

  it('log in, and stay logged out when the server says no', async () => {
    const fetchMock = mockFetch(() => json({ token: TOKEN, account: account() }));
    expect(await logIn('volo@example.com', 'correct horse battery')).toEqual(account());
    expect(bodyOf(sentRequest(fetchMock))).toEqual({ login: 'volo@example.com', password: 'correct horse battery' });
    expect(loadSession()).toEqual(SESSION);

    saveSession(undefined);
    mockFetch(() => json({ error: 'Wrong username or password.' }, 401));
    await expect(logIn('volo', 'wrong')).rejects.toThrow(new CloudSyncError('Wrong username or password.'));
    expect(loadSession()).toBeUndefined();
  });

  it('log out, here even when the server can’t be reached', async () => {
    saveSession(SESSION);
    const fetchMock = mockFetch(() => new Response(null, { status: 204 }));
    await logOut();
    const request = sentRequest(fetchMock);
    expect(request.url).toBe(`${SERVER}/api/sessions/current`);
    expect(request.method).toBe('DELETE');
    expect(request.headers.get('Authorization')).toBe(`Bearer ${TOKEN}`);
    expect(loadSession()).toBeUndefined();

    saveSession(SESSION);
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    await logOut();
    expect(loadSession()).toBeUndefined();
  });

  it('are needed for the list and the account, which make no request without one', async () => {
    const fetchMock = mockFetch(() => json([]));
    expect(await listCloudCampaigns()).toEqual([]);
    expect(await getAccount()).toBeUndefined();
    await expect(pushCampaign((await buildCampaign()).id)).rejects.toThrow('Log in first.');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('are forgotten when the server no longer knows the session', async () => {
    saveSession(SESSION);
    mockFetch(() => json({ error: 'You’ve been logged out. Log in again.' }, 401));
    await expect(listCloudCampaigns()).rejects.toThrow('You’ve been logged out. Log in again.');
    expect(loadSession()).toBeUndefined();
  });

  it('change the password', async () => {
    saveSession(SESSION);
    const fetchMock = mockFetch(() => new Response(null, { status: 204 }));
    await changePassword('old password', 'new password');
    const request = sentRequest(fetchMock);
    expect(request.url).toBe(`${SERVER}/api/accounts/me/password`);
    expect(bodyOf(request)).toEqual({ currentPassword: 'old password', newPassword: 'new password' });
    expect(loadSession()).toEqual(SESSION);
  });

  it('send the confirmation email again, and confirm it without being logged in', async () => {
    saveSession(SESSION);
    let fetchMock = mockFetch(() => new Response(null, { status: 204 }));
    await resendVerification();
    expect(sentRequest(fetchMock).url).toBe(`${SERVER}/api/accounts/me/verification`);

    saveSession(undefined);
    fetchMock = mockFetch(() => new Response(null, { status: 204 }));
    await verifyEmail('from-the-link');
    const request = sentRequest(fetchMock);
    expect(request.url).toBe(`${SERVER}/api/email-verifications`);
    expect(request.headers.get('Authorization')).toBeNull();
    expect(bodyOf(request)).toEqual({ token: 'from-the-link' });
  });

  it('reset a forgotten password, which logs in', async () => {
    let fetchMock = mockFetch(() => new Response(null, { status: 202 }));
    await requestPasswordReset('volo@example.com');
    expect(bodyOf(sentRequest(fetchMock))).toEqual({ email: 'volo@example.com' });

    fetchMock = mockFetch(() => json({ token: TOKEN, account: account() }));
    expect(await resetPassword('from-the-link', 'a brand new password')).toEqual(account());
    const request = sentRequest(fetchMock);
    expect(request.url).toBe(`${SERVER}/api/password-resets/complete`);
    expect(bodyOf(request)).toEqual({ token: 'from-the-link', newPassword: 'a brand new password' });
    expect(loadSession()).toEqual(SESSION);
  });

  it('can be deleted with all of their backups', async () => {
    saveSession(SESSION);
    const fetchMock = mockFetch(() => new Response(null, { status: 204 }));
    await deleteAccount('the password');
    const request = sentRequest(fetchMock);
    expect(request.url).toBe(`${SERVER}/api/accounts/me`);
    expect(request.method).toBe('DELETE');
    expect(bodyOf(request)).toEqual({ password: 'the password' });
    expect(loadSession()).toBeUndefined();
  });

  it('stay logged in when deleting fails', async () => {
    saveSession(SESSION);
    mockFetch(() => json({ error: 'That password isn’t right.' }, 403));
    await expect(deleteAccount('wrong')).rejects.toThrow('That password isn’t right.');
    expect(loadSession()).toEqual(SESSION);
  });
});

describe('backup times', () => {
  it('are recorded when a campaign is backed up, and forgotten when its backup is deleted', async () => {
    saveSession(SESSION);
    const campaign = await buildCampaign();
    mockFetch(() => json(summary({ id: campaign.id, updatedAt: '2026-10-14T09:30:00.000Z' })));
    expect(lastBackupTime(campaign.id)).toBeUndefined();

    await pushCampaign(campaign.id);
    expect(lastBackupTime(campaign.id)).toBe('2026-10-14T09:30:00.000Z');

    mockFetch(() => new Response(null, { status: 204 }));
    await deleteCloudCampaign(campaign.id);
    expect(lastBackupTime(campaign.id)).toBeUndefined();
  });

  it('are cleared when logging out or in as someone else', () => {
    saveSession(SESSION);
    saveBackupTime('a', '2026-10-14T09:30:00.000Z');
    saveSession({ token: 'another token', username: 'VOLO', emailVerified: true }); // the same account, logged in again
    expect(lastBackupTime('a')).toBeDefined();

    saveSession({ token: 'another token', username: 'Elminster', emailVerified: true });
    expect(lastBackupTime('a')).toBeUndefined();

    saveBackupTime('a', '2026-10-14T09:30:00.000Z');
    saveSession(undefined);
    expect(lastBackupTime('a')).toBeUndefined();
  });

  it('are cleared with a backup key from before accounts', () => {
    localStorage.setItem(preferenceStorageKey('backupKey'), '7KQ2-M9XD-A1B2-C3D4-E5F6-G7H8-J9K0-MNPQ');
    localStorage.setItem(preferenceStorageKey('backupKeySaved'), 'true');
    saveBackupTime('a', '2026-10-14T09:30:00.000Z');
    expect(loadSession()).toBeUndefined();
    expect(localStorage.getItem(preferenceStorageKey('backupKey'))).toBeNull();
    expect(localStorage.getItem(preferenceStorageKey('backupKeySaved'))).toBeNull();
    expect(lastBackupTime('a')).toBeUndefined();
  });
});

describe('online backup requests', () => {
  beforeEach(() => saveSession(SESSION));

  it('list the account’s campaigns, sending the session token', async () => {
    const list = [summary()];
    const fetchMock = mockFetch(() => json(list));

    expect(await listCloudCampaigns()).toEqual(list);

    const { url, method, headers } = sentRequest(fetchMock);
    expect(url).toBe(`${SERVER}/api/campaigns`);
    expect(method).toBe('GET');
    expect(headers.get('Authorization')).toBe(`Bearer ${TOKEN}`);
  });

  it('get the account and its usage, remembering whether the email is confirmed', async () => {
    saveSession({ ...SESSION, emailVerified: false });
    const fetchMock = mockFetch(() => json(account({ usedBytes: 14_000 })));
    expect(await getAccount()).toEqual(account({ usedBytes: 14_000 }));
    expect(sentRequest(fetchMock).url).toBe(`${SERVER}/api/accounts/me`);
    expect(loadSession()).toEqual(SESSION);
  });

  it('back up a campaign by uploading its backup zip', async () => {
    const campaign = await buildCampaign();
    const saved = summary({ id: campaign.id });
    const fetchMock = mockFetch(() => json(saved));

    expect(await pushCampaign(campaign.id)).toEqual(saved);

    const { url, init, headers } = sentRequest(fetchMock);
    expect(url).toBe(`${SERVER}/api/campaigns/${campaign.id}`);
    expect(init.method).toBe('PUT');
    expect(headers.get('Content-Type')).toBe('application/zip');
    const uploaded = backupFromZip(init.body as Uint8Array);
    const stored = await readCampaignBackup(campaign.id);
    expect({ ...uploaded, exportedAt: '' }).toEqual({ ...stored, exportedAt: '' });
  });

  it('restore a campaign, with its links, after it was deleted here', async () => {
    const campaign = await buildCampaign();
    const before = await readCampaignBackup(campaign.id, new Date(0));
    const linksBefore = await getAllLinks();
    const zip = await exportCampaign(campaign.id);
    await deleteCampaign(campaign.id);
    const fetchMock = mockFetch(() => new Response(zip, { headers: { 'Content-Type': 'application/zip' } }));
    const confirmReplace = vi.fn(() => Promise.resolve(true));

    const restored = await pullCampaign(campaign.id, confirmReplace);

    expect(restored).toEqual(campaign);
    expect(sentRequest(fetchMock).url).toBe(`${SERVER}/api/campaigns/${campaign.id}`);
    expect(confirmReplace).toHaveBeenCalledWith(expect.objectContaining({ campaign }));
    expect(await readCampaignBackup(campaign.id, new Date(0))).toEqual(before);
    expect(await getAllLinks()).toEqual(linksBefore);
  });

  it('change nothing if the user says no to replacing a campaign', async () => {
    const campaign = await buildCampaign();
    const zip = await exportCampaign(campaign.id);
    await renameCampaign(campaign.id, 'Changed since the backup');
    mockFetch(() => new Response(zip));

    expect(await pullCampaign(campaign.id, () => Promise.resolve(false))).toBeUndefined();
    expect((await getCampaign(campaign.id))?.name).toBe('Changed since the backup');
  });

  it('delete the online copy only', async () => {
    const campaign = await buildCampaign();
    const fetchMock = mockFetch(() => new Response(null, { status: 204 }));

    await deleteCloudCampaign(campaign.id);

    const { url, init } = sentRequest(fetchMock);
    expect(url).toBe(`${SERVER}/api/campaigns/${campaign.id}`);
    expect(init.method).toBe('DELETE');
    expect(await db.notes.where('campaignId').equals(campaign.id).count()).toBe(2);
  });
});

describe('online backup errors', () => {
  beforeEach(() => saveSession(SESSION));

  it('make no request without a server', async () => {
    const fetchMock = mockFetch(() => json([]));
    vi.stubEnv('VITE_SYNC_URL', '');
    await expect(listCloudCampaigns()).rejects.toThrow('isn’t available in this copy of the app');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('show the server’s reason when it refuses', async () => {
    mockFetch(() => json({ error: 'Your online backups are full (20 MB). Delete some backups to make room.' }, 413));
    await expect(listCloudCampaigns()).rejects.toThrow(
      new CloudSyncError('Your online backups are full (20 MB). Delete some backups to make room.'),
    );
  });

  it('are explained when they come without a reason', async () => {
    mockFetch(() => new Response('<html>Bad gateway</html>', { status: 502 }));
    await expect(listCloudCampaigns()).rejects.toThrow('error 502');
    mockFetch(() => new Response('Unauthorized', { status: 401 }));
    await expect(listCloudCampaigns()).rejects.toThrow('You’ve been logged out. Log in again.');
  });

  it('are explained when the server can’t be reached or takes too long', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    await expect(listCloudCampaigns()).rejects.toThrow(
      'Couldn’t connect. Check your internet connection and try again.',
    );

    vi.stubGlobal('fetch', () => Promise.reject(new DOMException('Timed out', 'TimeoutError')));
    await expect(listCloudCampaigns()).rejects.toThrow('didn’t answer in time');
  });

  it('reject a download that isn’t a backup, and change nothing', async () => {
    const campaign = await buildCampaign();
    mockFetch(() => new Response('not a zip'));
    await expect(pullCampaign(campaign.id, () => Promise.resolve(true))).rejects.toThrow('isn’t a zip file');
    expect(await getCampaign(campaign.id)).toEqual(campaign);
  });
});
