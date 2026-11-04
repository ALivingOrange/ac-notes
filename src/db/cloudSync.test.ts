import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  lastBackupTime,
  loadBackupKey,
  loadBackupKeySaved,
  loadWrappedDataKey,
  saveBackupKey,
  saveBackupKeySaved,
  saveWrappedDataKey,
} from '../lib/cloudSettings';
import { createDataKey, deriveRecoverySecrets, encryptText, unwrapDataKey } from '../lib/encryption';
import { backupFromZip, backupToZip, BackupError, readCampaignBackup } from './backup';
import { decryptBackup, encryptBackup } from './backupEncryption';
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
  UNREADABLE_NAME,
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

/** The login token the app sends for `key`. */
async function tokenOf(key: string): Promise<string> {
  return (await deriveRecoverySecrets(key)).recoveryProof;
}

/** A new data key for `key`, and its wrapped form, as made when the key was. */
async function newDataKey(key: string) {
  return createDataKey((await deriveRecoverySecrets(key)).wrapKey, (await deriveRecoverySecrets(key)).wrapKey);
}

/**
 * Makes `key` this browser's backup key, with its wrapped data key kept here,
 * as after backing up once. Returns the data key and its wrapped form.
 */
async function useKey(key = KEY) {
  const made = await newDataKey(key);
  saveBackupKey(key);
  saveWrappedDataKey(made.wrappedDataKey);
  return made;
}

/** The campaign's backup zip as this browser uploads it: encrypted with `dataKey`. */
async function encryptedZip(campaignId: string, dataKey: CryptoKey) {
  return backupToZip(await encryptBackup(await readCampaignBackup(campaignId), dataKey));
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
  it('are made by the first backup, which registers only a login token and an encrypted data key', async () => {
    const campaign = await buildCampaign();
    const saved = summary({ id: campaign.id, name: 'e1:…' });
    const fetchMock = mockFetch((url) => (url.endsWith('/api/owners') ? json({}, 201) : json(saved)));

    const { campaign: result, newKey } = await pushCampaign(campaign.id);

    expect(newKey).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/);
    // The server's answer has the encrypted name; the app shows the real one.
    expect(result).toEqual({ ...saved, name: 'Waterdeep' });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const create = nthRequest(fetchMock, 0);
    expect(create.url).toBe(`${SERVER}/api/owners`);
    expect(create.method).toBe('POST');
    expect(create.headers.get('Authorization')).toBeNull();
    const sent = String(create.init.body);
    const { loginToken, wrappedDataKey } = JSON.parse(sent) as { loginToken: string; wrappedDataKey: string };
    expect(loginToken).toBe(await tokenOf(newKey ?? ''));
    expect(wrappedDataKey.startsWith('e1:')).toBe(true);
    // The key itself never leaves the browser.
    expect(sent).not.toContain(newKey?.replace(/-/g, '').slice(0, 8));

    const upload = nthRequest(fetchMock, 1);
    expect(upload.method).toBe('PUT');
    expect(upload.headers.get('Authorization')).toBe(`Bearer ${loginToken}`);
    // The upload opens with the data key the key unwraps.
    const dataKey = await unwrapDataKey((await deriveRecoverySecrets(newKey ?? '')).wrapKey, wrappedDataKey, 'password');
    const uploaded = await decryptBackup(backupFromZip(upload.init.body as Uint8Array), dataKey);
    expect(uploaded.campaign.name).toBe('Waterdeep');

    expect(loadBackupKey()).toBe(newKey);
    expect(loadWrappedDataKey()).toBe(wrappedDataKey);
    expect(loadBackupKeySaved()).toBe(false);
  });

  it('are not made again by later backups', async () => {
    await useKey();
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

  it('can be entered: kept, with their data key, once the server knows them and the key opens it', async () => {
    const { wrappedDataKey } = await newDataKey(KEY);
    const fetchMock = mockFetch(() => json({ ...account({ campaignCount: 2 }), wrappedDataKey }));

    expect(await enterBackupKey(` ${KEY.toLowerCase().replace(/-/g, '')} `)).toEqual(account({ campaignCount: 2 }));

    const { url, headers } = sentRequest(fetchMock);
    expect(url).toBe(`${SERVER}/api/owners/me`);
    expect(headers.get('Authorization')).toBe(`Bearer ${await tokenOf(KEY)}`);
    expect(loadBackupKey()).toBe(KEY);
    expect(loadWrappedDataKey()).toBe(wrappedDataKey);
    // The user had the key, so there is no need to ask them to save it.
    expect(loadBackupKeySaved()).toBe(true);
  });

  it('that the server doesn’t know are not kept', async () => {
    await useKey();
    mockFetch(() => json({ error: 'This backup key isn’t recognized. Check it and try again.' }, 401));
    await expect(enterBackupKey(OTHER_KEY)).rejects.toThrow(
      new CloudSyncError('This backup key isn’t recognized. Check it and try again.'),
    );
    expect(loadBackupKey()).toBe(KEY);
  });

  it('that can’t open the data key the server has are not kept', async () => {
    const { wrappedDataKey } = await useKey();
    // The server answers for OTHER_KEY with a data key that only KEY opens.
    mockFetch(() => json({ ...account(), wrappedDataKey }));
    await expect(enterBackupKey(OTHER_KEY)).rejects.toThrow('This backup key can’t open its online backups.');
    expect(loadBackupKey()).toBe(KEY);
    expect(loadWrappedDataKey()).toBe(wrappedDataKey);
  });

  it('that are malformed are refused without a request', async () => {
    const fetchMock = mockFetch(() => json(account()));
    await expect(enterBackupKey('my password')).rejects.toThrow('That doesn’t look like a backup key.');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(loadBackupKey()).toBeUndefined();
  });

  it('can be deleted with all of their backups', async () => {
    await useKey();
    const fetchMock = mockFetch(() => new Response(null, { status: 204 }));

    await deleteBackupAccount();

    const { url, method } = sentRequest(fetchMock);
    expect(url).toBe(`${SERVER}/api/owners/me`);
    expect(method).toBe('DELETE');
    expect(loadBackupKey()).toBeUndefined();
    expect(loadWrappedDataKey()).toBeUndefined();
  });
});

describe('backup times', () => {
  it('are recorded when a campaign is backed up, and forgotten when its backup is deleted', async () => {
    await useKey();
    const campaign = await buildCampaign();
    mockFetch(() => json(summary({ id: campaign.id, updatedAt: '2026-10-14T09:30:00.000Z' })));
    expect(lastBackupTime(campaign.id)).toBeUndefined();

    await pushCampaign(campaign.id);
    expect(lastBackupTime(campaign.id)).toBe('2026-10-14T09:30:00.000Z');

    mockFetch(() => new Response(null, { status: 204 }));
    await deleteCloudCampaign(campaign.id);
    expect(lastBackupTime(campaign.id)).toBeUndefined();
  });

  it('are cleared, with the “saved it” flag and the data key, when the key changes', async () => {
    await useKey();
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
    expect(loadWrappedDataKey()).toBeUndefined();
  });
});

describe('online backup requests', () => {
  let dataKey: CryptoKey;
  let wrappedDataKey: string;
  beforeEach(async () => {
    ({ dataKey, wrappedDataKey } = await useKey());
  });

  it('list the key’s campaigns, sending the login token, and decrypt their names', async () => {
    const id = crypto.randomUUID();
    const name = await encryptText(dataKey, 'Curse of Strahd', `campaign:${id}:name`);
    const moved = summary({ name }); // the name of another campaign
    const fetchMock = mockFetch(() => json([summary({ id, name }), moved]));

    expect(await listCloudCampaigns()).toEqual([
      summary({ id, name: 'Curse of Strahd' }),
      { ...moved, name: UNREADABLE_NAME },
    ]);

    const { url, method, headers } = sentRequest(fetchMock);
    expect(url).toBe(`${SERVER}/api/campaigns`);
    expect(method).toBe('GET');
    expect(headers.get('Authorization')).toBe(`Bearer ${await tokenOf(KEY)}`);
  });

  it('get the key’s usage', async () => {
    const fetchMock = mockFetch(() => json({ ...account({ usedBytes: 14_000 }), wrappedDataKey }));
    expect(await getBackupAccount()).toEqual(account({ usedBytes: 14_000 }));
    expect(sentRequest(fetchMock).url).toBe(`${SERVER}/api/owners/me`);
  });

  it('back up a campaign by uploading its backup zip, encrypted', async () => {
    const campaign = await buildCampaign();
    const saved = summary({ id: campaign.id });
    const fetchMock = mockFetch(() => json(saved));

    expect(await pushCampaign(campaign.id)).toEqual({ campaign: saved });

    const { url, init, headers } = sentRequest(fetchMock);
    expect(url).toBe(`${SERVER}/api/campaigns/${campaign.id}`);
    expect(init.method).toBe('PUT');
    expect(headers.get('Content-Type')).toBe('application/zip');
    const uploaded = backupFromZip(init.body as Uint8Array);
    expect(JSON.stringify(uploaded)).not.toMatch(/Waterdeep|Volo|Session 1/);
    const stored = await readCampaignBackup(campaign.id);
    expect({ ...(await decryptBackup(uploaded, dataKey)), exportedAt: '' }).toEqual({ ...stored, exportedAt: '' });
  });

  it('fetch the data key from the server first if this browser doesn’t have it', async () => {
    saveBackupKey(undefined);
    saveBackupKey(KEY);
    const campaign = await buildCampaign();
    const fetchMock = mockFetch((url) =>
      url.endsWith('/api/owners/me') ? json({ ...account(), wrappedDataKey }) : json(summary({ id: campaign.id })),
    );

    await pushCampaign(campaign.id);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(nthRequest(fetchMock, 0).url).toBe(`${SERVER}/api/owners/me`);
    expect(nthRequest(fetchMock, 1).method).toBe('PUT');
    expect(loadWrappedDataKey()).toBe(wrappedDataKey);
    const uploaded = backupFromZip(nthRequest(fetchMock, 1).init.body as Uint8Array);
    expect((await decryptBackup(uploaded, dataKey)).campaign.name).toBe('Waterdeep');
  });

  it('restore a campaign, with its links, after it was deleted here', async () => {
    const campaign = await buildCampaign();
    const before = await readCampaignBackup(campaign.id, new Date(0));
    const linksBefore = await getAllLinks();
    const zip = await encryptedZip(campaign.id, dataKey);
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
    const zip = await encryptedZip(campaign.id, dataKey);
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
  beforeEach(async () => {
    await useKey();
  });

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

  it('reject a download that doesn’t decrypt, and change nothing', async () => {
    const campaign = await buildCampaign();
    const otherKey = (await newDataKey(KEY)).dataKey;
    const zip = await encryptedZip(campaign.id, otherKey);
    await renameCampaign(campaign.id, 'Changed since the backup');
    mockFetch(() => new Response(zip));
    const confirmReplace = vi.fn(() => Promise.resolve(true));

    await expect(pullCampaign(campaign.id, confirmReplace)).rejects.toThrow(BackupError);
    expect(confirmReplace).not.toHaveBeenCalled();
    expect((await getCampaign(campaign.id))?.name).toBe('Changed since the backup');
  });

  it('reject a download that isn’t encrypted, and change nothing', async () => {
    const campaign = await buildCampaign();
    const zip = await backupToZip(await readCampaignBackup(campaign.id));
    await renameCampaign(campaign.id, 'Changed since the backup');
    mockFetch(() => new Response(zip));

    await expect(pullCampaign(campaign.id, () => Promise.resolve(true))).rejects.toThrow(
      'This online backup can’t be opened with this backup key.',
    );
    expect((await getCampaign(campaign.id))?.name).toBe('Changed since the backup');
  });

  it('reject a download that isn’t a backup, and change nothing', async () => {
    const campaign = await buildCampaign();
    mockFetch(() => new Response('not a zip'));
    await expect(pullCampaign(campaign.id, () => Promise.resolve(true))).rejects.toThrow('isn’t a zip file');
    expect(await getCampaign(campaign.id)).toEqual(campaign);
  });
});
