import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveSyncToken } from '../lib/cloudSettings';
import { backupFromZip, exportCampaign, readCampaignBackup } from './backup';
import { createCampaign, deleteCampaign, getCampaign, renameCampaign } from './campaigns';
import {
  CloudSyncError,
  deleteCloudCampaign,
  listCloudCampaigns,
  pullCampaign,
  pushCampaign,
  type CloudCampaign,
} from './cloudSync';
import { getAllLinks } from './linkIndex';
import { createMap } from './maps';
import { createNote } from './notes';
import { createPin } from './pins';
import { db } from './schema';

const SERVER = 'https://sync.example';

/** localStorage for the sync token (Node has none). */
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

/** The one request the mock received. */
function sentRequest(fetchMock: ReturnType<typeof mockFetch>): { url: string; init: RequestInit; headers: Headers } {
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init = {}] = fetchMock.mock.calls[0] ?? [];
  return { url: String(url), init, headers: new Headers(init.headers) };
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
  saveSyncToken('  secret-token-0123456789 ');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('cloud sync requests', () => {
  it('lists cloud campaigns, sending the trimmed token', async () => {
    const list = [summary()];
    const fetchMock = mockFetch(() => json(list));

    expect(await listCloudCampaigns()).toEqual(list);

    const { url, init, headers } = sentRequest(fetchMock);
    expect(url).toBe(`${SERVER}/api/campaigns`);
    expect(init.method ?? 'GET').toBe('GET');
    expect(headers.get('Authorization')).toBe('Bearer secret-token-0123456789');
  });

  it('backs up a campaign by uploading its backup zip', async () => {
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

  it('restores a campaign from the server, with its links, after it was deleted here', async () => {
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

  it('changes nothing if the user says no to replacing a campaign', async () => {
    const campaign = await buildCampaign();
    const zip = await exportCampaign(campaign.id);
    await renameCampaign(campaign.id, 'Changed since the backup');
    mockFetch(() => new Response(zip));

    expect(await pullCampaign(campaign.id, () => Promise.resolve(false))).toBeUndefined();
    expect((await getCampaign(campaign.id))?.name).toBe('Changed since the backup');
  });

  it('deletes the cloud copy only', async () => {
    const campaign = await buildCampaign();
    const fetchMock = mockFetch(() => new Response(null, { status: 204 }));

    await deleteCloudCampaign(campaign.id);

    const { url, init } = sentRequest(fetchMock);
    expect(url).toBe(`${SERVER}/api/campaigns/${campaign.id}`);
    expect(init.method).toBe('DELETE');
    expect(await db.notes.where('campaignId').equals(campaign.id).count()).toBe(2);
  });
});

describe('cloud sync errors', () => {
  it('makes no request without a server or a token', async () => {
    const fetchMock = mockFetch(() => json([]));
    vi.stubEnv('VITE_SYNC_URL', '');
    await expect(listCloudCampaigns()).rejects.toThrow('isn’t set up for this copy of the app');

    vi.stubEnv('VITE_SYNC_URL', SERVER);
    saveSyncToken('   ');
    await expect(listCloudCampaigns()).rejects.toThrow('Enter the sync token first');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the server’s reason when it refuses', async () => {
    mockFetch(() => json({ error: 'The sync token is missing or wrong.' }, 401));
    await expect(listCloudCampaigns()).rejects.toThrow(new CloudSyncError('The sync token is missing or wrong.'));
  });

  it('explains errors that come without a reason', async () => {
    mockFetch(() => new Response('<html>Bad gateway</html>', { status: 502 }));
    await expect(listCloudCampaigns()).rejects.toThrow('error 502');
  });

  it('explains when the server can’t be reached or takes too long', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new TypeError('Failed to fetch')));
    await expect(listCloudCampaigns()).rejects.toThrow('Couldn’t reach the server');

    vi.stubGlobal('fetch', () => Promise.reject(new DOMException('Timed out', 'TimeoutError')));
    await expect(listCloudCampaigns()).rejects.toThrow('didn’t answer in time');
  });

  it('rejects a download that isn’t a backup, and changes nothing', async () => {
    const campaign = await buildCampaign();
    mockFetch(() => new Response('not a zip'));
    await expect(pullCampaign(campaign.id, () => Promise.resolve(true))).rejects.toThrow('isn’t a zip file');
    expect(await getCampaign(campaign.id)).toEqual(campaign);
  });
});
