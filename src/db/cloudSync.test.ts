import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  lastBackupTime,
  loadBackupKey,
  loadBackupKeySaved,
  saveBackupKey,
  saveBackupKeySaved,
} from '../lib/cloudSettings';
import { backupFromZip, exportCampaign, readCampaignBackup } from './backup';
import { createCampaign, deleteCampaign, getCampaign, renameCampaign } from './campaigns';
import {
  CloudSyncError,
  deleteBackupAccount,
  deleteCloudCampaign,
  enterBackupKey,
  getBackupAccount,
  listCloudCampaigns,
  pullCampaign,
  pushCampaign,
  type BackupAccount,
  type CloudCampaign,
} from './cloudSync';
import { db } from './database';
import { getAllLinks } from './linkIndex';
import { createMap } from './maps';
import { createNote } from './notes';
import { createPin } from './pins';

const SERVER = 'https://sync.example';
const KEY = '7KQ2-M9XD-A1B2-C3D4-E5F6-G7H8-J9K0-MNPQ';
const OTHER_KEY = 'ZZZZ-YYYY-XXXX-WWWW-VVVV-TTTT-SSSS-RRRR';

/** localStorage for the backup key (Node has none). */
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

function account(overrides: Partial<BackupAccount> = {}): BackupAccount {
  const quotaBytes = 100 * 1024 * 1024;
  return { createdAt: '2026-10-13T18:00:00.000Z', usedBytes: 0, quotaBytes, campaignCount: 0, ...overrides };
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

describe('backup keys', () => {
  it('are made by the first backup, which then uploads with the new key', async () => {
    const campaign = await buildCampaign();
    const saved = summary({ id: campaign.id });
    const fetchMock = mockFetch((url) => (url.endsWith('/api/owners') ? json({ key: KEY }, 201) : json(saved)));

    expect(await pushCampaign(campaign.id)).toEqual({ campaign: saved, newKey: KEY });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const create = nthRequest(fetchMock, 0);
    expect(create.url).toBe(`${SERVER}/api/owners`);
    expect(create.method).toBe('POST');
    expect(create.headers.get('Authorization')).toBeNull();
    const upload = nthRequest(fetchMock, 1);
    expect(upload.method).toBe('PUT');
    expect(upload.headers.get('Authorization')).toBe(`Bearer ${KEY}`);
    expect(loadBackupKey()).toBe(KEY);
    expect(loadBackupKeySaved()).toBe(false);
  });

  it('are not made again by later backups', async () => {
    saveBackupKey(KEY);
    const campaign = await buildCampaign();
    const fetchMock = mockFetch(() => json(summary({ id: campaign.id })));

    expect(await pushCampaign(campaign.id)).not.toHaveProperty('newKey');
    expect(sentRequest(fetchMock).method).toBe('PUT');
    expect(loadBackupKey()).toBe(KEY);
  });

  it('are needed for the list and the account, which make no request without one', async () => {
    const fetchMock = mockFetch(() => json([]));
    expect(await listCloudCampaigns()).toEqual([]);
    expect(await getBackupAccount()).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('can be entered: kept only once the server knows them', async () => {
    const fetchMock = mockFetch(() => json(account({ campaignCount: 2 })));

    expect(await enterBackupKey(` ${KEY.toLowerCase().replace(/-/g, '')} `)).toEqual(account({ campaignCount: 2 }));

    const { url, headers } = sentRequest(fetchMock);
    expect(url).toBe(`${SERVER}/api/owners/me`);
    expect(headers.get('Authorization')).toBe(`Bearer ${KEY.replace(/-/g, '')}`);
    expect(loadBackupKey()).toBe(KEY);
    // The user had the key, so there is no need to ask them to save it.
    expect(loadBackupKeySaved()).toBe(true);
  });

  it('that the server doesn’t know are not kept', async () => {
    saveBackupKey(KEY);
    mockFetch(() => json({ error: 'This backup key isn’t recognized. Check it and try again.' }, 401));
    await expect(enterBackupKey(OTHER_KEY)).rejects.toThrow(
      new CloudSyncError('This backup key isn’t recognized. Check it and try again.'),
    );
    expect(loadBackupKey()).toBe(KEY);
  });

  it('that are malformed are refused without a request', async () => {
    const fetchMock = mockFetch(() => json(account()));
    await expect(enterBackupKey('my password')).rejects.toThrow('That doesn’t look like a backup key.');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(loadBackupKey()).toBeUndefined();
  });

  it('can be deleted with all of their backups', async () => {
    saveBackupKey(KEY);
    const fetchMock = mockFetch(() => new Response(null, { status: 204 }));

    await deleteBackupAccount();

    const { url, method } = sentRequest(fetchMock);
    expect(url).toBe(`${SERVER}/api/owners/me`);
    expect(method).toBe('DELETE');
    expect(loadBackupKey()).toBeUndefined();
  });
});

describe('backup times', () => {
  it('are recorded when a campaign is backed up, and forgotten when its backup is deleted', async () => {
    saveBackupKey(KEY);
    const campaign = await buildCampaign();
    mockFetch(() => json(summary({ id: campaign.id, updatedAt: '2026-10-14T09:30:00.000Z' })));
    expect(lastBackupTime(campaign.id)).toBeUndefined();

    await pushCampaign(campaign.id);
    expect(lastBackupTime(campaign.id)).toBe('2026-10-14T09:30:00.000Z');

    mockFetch(() => new Response(null, { status: 204 }));
    await deleteCloudCampaign(campaign.id);
    expect(lastBackupTime(campaign.id)).toBeUndefined();
  });

  it('are cleared, with the “saved it” flag, when the key changes', async () => {
    saveBackupKey(KEY);
    const campaign = await buildCampaign();
    mockFetch(() => json(summary({ id: campaign.id })));
    await pushCampaign(campaign.id);
    saveBackupKeySaved(true);

    saveBackupKey(KEY.toLowerCase()); // the same key, written differently: nothing changes
    expect(lastBackupTime(campaign.id)).toBeDefined();
    expect(loadBackupKeySaved()).toBe(true);

    saveBackupKey(OTHER_KEY);
    expect(lastBackupTime(campaign.id)).toBeUndefined();
    expect(loadBackupKeySaved()).toBe(false);
  });
});

describe('online backup requests', () => {
  beforeEach(() => saveBackupKey(KEY));

  it('list the key’s campaigns, sending the key', async () => {
    const list = [summary()];
    const fetchMock = mockFetch(() => json(list));

    expect(await listCloudCampaigns()).toEqual(list);

    const { url, method, headers } = sentRequest(fetchMock);
    expect(url).toBe(`${SERVER}/api/campaigns`);
    expect(method).toBe('GET');
    expect(headers.get('Authorization')).toBe(`Bearer ${KEY}`);
  });

  it('get the key’s usage', async () => {
    const fetchMock = mockFetch(() => json(account({ usedBytes: 14_000 })));
    expect(await getBackupAccount()).toEqual(account({ usedBytes: 14_000 }));
    expect(sentRequest(fetchMock).url).toBe(`${SERVER}/api/owners/me`);
  });

  it('back up a campaign by uploading its backup zip', async () => {
    const campaign = await buildCampaign();
    const saved = summary({ id: campaign.id });
    const fetchMock = mockFetch(() => json(saved));

    expect(await pushCampaign(campaign.id)).toEqual({ campaign: saved });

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
  beforeEach(() => saveBackupKey(KEY));

  it('make no request without a server', async () => {
    const fetchMock = mockFetch(() => json([]));
    vi.stubEnv('VITE_SYNC_URL', '');
    await expect(listCloudCampaigns()).rejects.toThrow('isn’t available in this copy of the app');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('show the server’s reason when it refuses', async () => {
    mockFetch(() => json({ error: 'Your online backups are full (100 MB). Delete some backups to make room.' }, 413));
    await expect(listCloudCampaigns()).rejects.toThrow(
      new CloudSyncError('Your online backups are full (100 MB). Delete some backups to make room.'),
    );
  });

  it('are explained when they come without a reason', async () => {
    mockFetch(() => new Response('<html>Bad gateway</html>', { status: 502 }));
    await expect(listCloudCampaigns()).rejects.toThrow('error 502');
    mockFetch(() => new Response('Unauthorized', { status: 401 }));
    await expect(listCloudCampaigns()).rejects.toThrow('This backup key isn’t recognized.');
  });

  it('are explained when the server can’t be reached or takes too long', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    await expect(listCloudCampaigns()).rejects.toThrow(
      'Couldn’t connect. Check your internet connection and try again.',
    );

    vi.stubGlobal('fetch', () => Promise.reject(new DOMException('Timed out', 'TimeoutError')));
    await expect(listCloudCampaigns()).rejects.toThrow('didn’t answer in time');
  });

  it('keep no key when making one fails', async () => {
    saveBackupKey(undefined);
    const campaign = await buildCampaign();
    mockFetch(() => json({ error: 'Too many people started online backups in the last hour. Try again later.' }, 429));
    await expect(pushCampaign(campaign.id)).rejects.toThrow('Try again later');
    expect(loadBackupKey()).toBeUndefined();
  });

  it('reject a download that isn’t a backup, and change nothing', async () => {
    const campaign = await buildCampaign();
    mockFetch(() => new Response('not a zip'));
    await expect(pullCampaign(campaign.id, () => Promise.resolve(true))).rejects.toThrow('isn’t a zip file');
    expect(await getCampaign(campaign.id)).toEqual(campaign);
  });
});
