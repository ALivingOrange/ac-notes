// Map images kept in an image store (R2 in production, in memory here) instead
// of Postgres, against the real test database (TEST_DATABASE_URL).

import { strToU8, zipSync } from 'fflate';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { backupFromZip, backupToZip } from '../src/backupFormat.js';
import { ORPHAN_MIN_AGE_MS, purgeDueBackups, sweepOrphans } from '../src/db.js';
import { createMemoryStore, MissingImageError, type ImageStore } from '../src/imageStore.js';
import { encryptedSampleZip, loginSecretOf, makeBackup, unpack, useTestApp } from './helpers.js';

const { pool, makeApp, newAccount, requestWith, postJson } = useTestApp();

const sampleId = backupFromZip(encryptedSampleZip()).campaign.id;

let memory: ReturnType<typeof createMemoryStore>;
/** The store the app uses; tests may wrap memory.store to make it fail. */
let store: ImageStore;
let key: string;

beforeEach(async () => {
  memory = createMemoryStore();
  store = memory.store;
  key = await newAccount();
});

/** An app that keeps images in `store` (looked up on each call, so tests can swap it). */
function appWithStore() {
  const proxy: ImageStore = {
    put: (...args) => store.put(...args),
    get: (...args) => store.get(...args),
    delete: (...args) => store.delete(...args),
    list: () => store.list(),
  };
  return makeApp(undefined, proxy);
}

const app = appWithStore();

function put(id: string, zip: Uint8Array, target = app) {
  const init = { method: 'PUT', body: zip, headers: { 'Content-Type': 'application/zip' } };
  return requestWith(key, `/api/campaigns/${id}`, init, target);
}

async function download(id: string, target = app): Promise<Uint8Array> {
  const response = await requestWith(key, `/api/campaigns/${id}`, {}, target);
  expect(response.status).toBe(200);
  return new Uint8Array(await response.arrayBuffer());
}

/** Each image row's object, sorted; null for rows that hold their bytes. */
async function imageRows() {
  const result = await pool.query<{ object_key: string | null; has_bytes: boolean }>(
    'SELECT object_key, bytes IS NOT NULL AS has_bytes FROM images ORDER BY object_key',
  );
  return result.rows;
}

function storedKeys(): string[] {
  return [...memory.objects.keys()].sort();
}

/** Silences and returns the console.error spy, for tests where the server logs a failure on purpose. */
function quietErrors() {
  return vi.spyOn(console, 'error').mockImplementation(() => {});
}

describe('images in an image store', () => {
  it('are kept in the store, and the backup comes back exactly as uploaded', async () => {
    const zip = encryptedSampleZip();
    expect((await put(sampleId, zip)).status).toBe(200);

    const rows = await imageRows();
    expect(rows).toHaveLength(3);
    expect(rows.every((row) => !row.has_bytes)).toBe(true);
    expect(rows.map((row) => row.object_key)).toEqual(storedKeys());
    for (const objectKey of storedKeys()) expect(objectKey).toContain(`/${sampleId}/`);

    expect(unpack(await download(sampleId))).toEqual(unpack(zip));
  });

  it('are replaced with the campaign, leaving no old objects', async () => {
    await put(sampleId, encryptedSampleZip());
    const before = storedKeys();
    expect((await put(sampleId, encryptedSampleZip())).status).toBe(200);

    expect(storedKeys()).toHaveLength(3);
    expect(storedKeys().some((objectKey) => before.includes(objectKey))).toBe(false);
    expect((await imageRows()).map((row) => row.object_key)).toEqual(storedKeys());
  });

  it('are deleted with their campaign', async () => {
    const other = makeBackup();
    await put(sampleId, encryptedSampleZip());
    await put(other.campaign.id, backupToZip(other));
    expect(storedKeys()).toHaveLength(5);

    const response = await requestWith(key, `/api/campaigns/${sampleId}`, { method: 'DELETE' }, app);
    expect(response.status).toBe(204);
    expect(storedKeys()).toHaveLength(2);
    expect(unpack(await download(other.campaign.id))).toEqual(unpack(backupToZip(other)));
  });

  it('are deleted with their account', async () => {
    await put(sampleId, encryptedSampleZip());
    const response = await postJson('/api/accounts/me', { loginSecret: loginSecretOf() }, key, 'DELETE', app);
    expect(response.status).toBe(204);
    expect(storedKeys()).toEqual([]);
  });

  it('leave the stored copy as it was when an upload to the store fails', async () => {
    const errors = quietErrors();
    await put(sampleId, encryptedSampleZip());
    const before = { keys: storedKeys(), zip: await download(sampleId) };

    let puts = 0;
    store = {
      ...memory.store,
      put: async (...args) => {
        if (++puts === 2) throw new Error('R2 is down');
        await memory.store.put(...args);
      },
    };
    expect((await put(sampleId, encryptedSampleZip())).status).toBe(500);

    expect(storedKeys()).toEqual(before.keys);
    store = memory.store;
    expect(unpack(await download(sampleId))).toEqual(unpack(before.zip));
    errors.mockRestore();
  });

  it('leave nothing behind when the database refuses the upload', async () => {
    await put(sampleId, encryptedSampleZip());
    const before = storedKeys();

    const thief = makeBackup();
    const [stolen] = backupFromZip(encryptedSampleZip()).notes;
    if (!stolen) throw new Error('expected a note');
    thief.notes.push({ ...stolen, campaignId: thief.campaign.id });
    expect((await put(thief.campaign.id, backupToZip(thief))).status).toBe(409);

    expect(storedKeys()).toEqual(before);
  });

  it('are not uploaded when the backup won’t fit', async () => {
    const small = makeApp({ ownerQuotaBytes: 1000 }, memory.store);
    const putSpy = vi.spyOn(memory.store, 'put');
    expect((await put(sampleId, encryptedSampleZip(), small)).status).toBe(413);
    expect(putSpy).not.toHaveBeenCalled();
    expect(storedKeys()).toEqual([]);
  });

  it('still back up when old objects can’t be deleted (the sweep gets them)', async () => {
    const errors = quietErrors();
    await put(sampleId, encryptedSampleZip());
    store = { ...memory.store, delete: async () => Promise.reject(new Error('R2 is down')) };
    expect((await put(sampleId, encryptedSampleZip())).status).toBe(200);
    expect(storedKeys()).toHaveLength(6);
    expect(errors).toHaveBeenCalledWith(expect.stringContaining('Could not delete'), expect.any(Error));
    errors.mockRestore();
  });

  it('are read again if an upload replaced them meanwhile', async () => {
    await put(sampleId, encryptedSampleZip());
    let firstGet = true;
    store = {
      ...memory.store,
      get: async (objectKey) => {
        if (firstGet) {
          firstGet = false;
          throw new MissingImageError(objectKey);
        }
        return memory.store.get(objectKey);
      },
    };
    expect(unpack(await download(sampleId))).toEqual(unpack(encryptedSampleZip()));
  });
});

describe('images stored before the image store', () => {
  /** An app without a store, as the server ran before. */
  const postgresOnly = () => makeApp();

  it('stay in Postgres while there is no store', async () => {
    expect((await put(sampleId, encryptedSampleZip(), postgresOnly())).status).toBe(200);
    expect((await imageRows()).every((row) => row.has_bytes && row.object_key === null)).toBe(true);
  });

  it('are still read from Postgres, and move to the store on the next backup', async () => {
    await put(sampleId, encryptedSampleZip(), postgresOnly());
    expect(unpack(await download(sampleId))).toEqual(unpack(encryptedSampleZip()));

    await put(sampleId, encryptedSampleZip());
    expect((await imageRows()).every((row) => !row.has_bytes)).toBe(true);
    expect(storedKeys()).toHaveLength(3);
  });

  it('can’t be read by a server that has lost its store settings', async () => {
    const errors = quietErrors();
    await put(sampleId, encryptedSampleZip());
    const response = await requestWith(key, `/api/campaigns/${sampleId}`, {}, postgresOnly());
    expect(response.status).toBe(500);
    errors.mockRestore();
  });

  it('must have their bytes or an object, not both or neither', async () => {
    await put(sampleId, encryptedSampleZip(), postgresOnly());
    await expect(pool.query("UPDATE images SET object_key = 'x'")).rejects.toThrow('images_bytes_or_object_key');
    await expect(pool.query('UPDATE images SET bytes = NULL')).rejects.toThrow('images_bytes_or_object_key');
  });
});

describe('sweeping the image store', () => {
  it('deletes old objects no image uses, and keeps the rest', async () => {
    await put(sampleId, encryptedSampleZip());
    const used = storedKeys();
    const now = new Date();
    const old = new Date(now.getTime() - ORPHAN_MIN_AGE_MS);
    const young = new Date(now.getTime() - ORPHAN_MIN_AGE_MS + 1000);
    // Pretend the campaign's own objects are old too: being used must be enough to keep them.
    for (const objectKey of used) memory.objects.get(objectKey)!.uploadedAt = old;
    memory.objects.set('left/over', { bytes: new Uint8Array([1]), type: 'image/png', uploadedAt: old });
    memory.objects.set('upload/in/progress', { bytes: new Uint8Array([1]), type: 'image/png', uploadedAt: young });

    expect(await sweepOrphans(pool, memory.store, now)).toBe(1);
    expect(storedKeys()).toEqual([...used, 'upload/in/progress'].sort());
  });
});

describe('hostile uploads', () => {
  it('stores nothing when many images name one file, so a small zip can’t fill the store', async () => {
    const { manifest, files } = unpack(encryptedSampleZip());
    const { campaign, images } = manifest as { campaign: { id: string }; images: { file: string; id: string }[] };
    const [first] = images;
    const shared = images.map((image) => ({ ...image, file: first!.file }));
    const zip = zipSync({
      ...files,
      'campaign.json': strToU8(JSON.stringify({ ...(manifest as object), images: shared })),
    });

    const response = await put(campaign.id, zip);

    expect(response.status).toBe(400);
    expect(storedKeys()).toEqual([]);
    expect(await imageRows()).toEqual([]);
  });
});

describe('backups whose wait for deletion ran out', () => {
  it('take their images out of the store, and leave other accounts’ alone', async () => {
    const other = await newAccount();
    const otherBackup = makeBackup();
    const init = { method: 'PUT', body: backupToZip(otherBackup), headers: { 'Content-Type': 'application/zip' } };
    expect((await requestWith(other, `/api/campaigns/${otherBackup.campaign.id}`, init, app)).status).toBe(200);
    expect((await put(sampleId, encryptedSampleZip())).status).toBe(200);
    expect(storedKeys()).toHaveLength(5);

    await pool.query(
      `UPDATE owners SET wrapped_data_key = NULL, backups_delete_at = now() - interval '1 second'
       WHERE id IN (SELECT owner_id FROM campaigns WHERE id = $1)`,
      [sampleId],
    );
    expect(await purgeDueBackups(pool, store)).toBe(1);

    expect(storedKeys()).toHaveLength(2);
    expect(await purgeDueBackups(pool, store)).toBe(0);
  });
});
