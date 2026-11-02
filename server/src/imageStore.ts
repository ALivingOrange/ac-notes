// Where map images are kept when they are not in Postgres: a Cloudflare R2
// bucket, through its S3-compatible API. Optional: without the R2 settings the
// server keeps images in the images table, as it always did (see db.ts).
//
// Objects are named <ownerId>/<campaignId>/<uploadId>/<imageId>. Every upload
// writes a fresh set under a new uploadId instead of overwriting the old one,
// so a failed upload never damages the copy that is already stored.

import { AwsClient } from 'aws4fetch';

/** One object in the store, as a listing shows it. */
export interface StoredObject {
  key: string;
  uploadedAt: Date;
}

export interface ImageStore {
  put(key: string, bytes: Uint8Array, type: string): Promise<void>;
  /** Throws a MissingImageError if there is no such object. */
  get(key: string): Promise<Uint8Array>;
  /** Deletes the objects; ones that are already gone are skipped. */
  delete(keys: string[]): Promise<void>;
  /** Every object in the store. */
  list(): Promise<StoredObject[]>;
}

export class MissingImageError extends Error {
  name = 'MissingImageError';
  constructor(key: string) {
    super(`The image ${key} is missing from storage.`);
  }
}

/** The name of an image's object. */
export function imageObjectKey(ownerId: string, campaignId: string, uploadId: string, imageId: string): string {
  return `${ownerId}/${campaignId}/${uploadId}/${imageId}`;
}

/** How many requests to the store run at once. */
const PARALLEL_REQUESTS = 4;

/** Calls `run` on every item, at most PARALLEL_REQUESTS at a time. Rejects with the first error. */
export async function forEachLimited<T>(items: T[], run: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const item = items[next++] as T;
      await run(item);
    }
  }
  const workers = Array.from({ length: Math.min(PARALLEL_REQUESTS, items.length) }, worker);
  await Promise.all(workers);
}

// ---------------------------------------------------------------------------
// R2
// ---------------------------------------------------------------------------

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

/** Undoes the escaping S3 does in its XML answers. */
function decodeXml(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** The text of the first <tag> in `xml`, or undefined. */
function tagText(xml: string, tag: string): string | undefined {
  const match = new RegExp(`<${tag}>([^<]*)</${tag}>`).exec(xml);
  return match?.[1] === undefined ? undefined : decodeXml(match[1]);
}

/**
 * A store in an R2 bucket. `fetchFn` is the global fetch; the tests pass a
 * fake one to check the requests without a real bucket.
 */
export function createR2Store(config: R2Config, fetchFn: typeof fetch = fetch): ImageStore {
  const client = new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    service: 's3',
    region: 'auto',
  });
  const bucketUrl = `https://${config.accountId}.r2.cloudflarestorage.com/${encodeURIComponent(config.bucket)}`;

  function objectUrl(key: string): string {
    return `${bucketUrl}/${key.split('/').map(encodeURIComponent).join('/')}`;
  }

  /** Signs and sends a request, and throws unless the answer is one of `okStatuses`. */
  async function send(url: string, init: RequestInit, okStatuses = [200]): Promise<Response> {
    const response = await fetchFn(await client.sign(url, init));
    if (!okStatuses.includes(response.status)) {
      const detail = tagText(await response.text(), 'Message') ?? '';
      throw new Error(`R2 answered ${response.status} to ${init.method ?? 'GET'} ${url}. ${detail}`.trim());
    }
    return response;
  }

  return {
    async put(key, bytes, type) {
      await send(objectUrl(key), { method: 'PUT', body: bytes, headers: { 'Content-Type': type } });
    },

    async get(key) {
      const response = await send(objectUrl(key), { method: 'GET' }, [200, 404]);
      if (response.status === 404) throw new MissingImageError(key);
      return new Uint8Array(await response.arrayBuffer());
    },

    async delete(keys) {
      // One request per object: S3's batch delete needs a checksum header, and backups have few images.
      await forEachLimited(keys, async (key) => {
        await send(objectUrl(key), { method: 'DELETE' }, [200, 204, 404]);
      });
    },

    async list() {
      const objects: StoredObject[] = [];
      let token: string | undefined;
      do {
        const params = new URLSearchParams({ 'list-type': '2' });
        if (token !== undefined) params.set('continuation-token', token);
        const xml = await (await send(`${bucketUrl}?${params}`, { method: 'GET' })).text();
        for (const [, contents = ''] of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
          const key = tagText(contents, 'Key');
          const modified = tagText(contents, 'LastModified');
          if (key !== undefined && modified !== undefined) objects.push({ key, uploadedAt: new Date(modified) });
        }
        token = tagText(xml, 'IsTruncated') === 'true' ? tagText(xml, 'NextContinuationToken') : undefined;
      } while (token !== undefined);
      return objects;
    },
  };
}

// ---------------------------------------------------------------------------
// In memory, for the tests
// ---------------------------------------------------------------------------

/** A store that keeps objects in a Map. `objects` is exposed so tests can look inside. */
export function createMemoryStore(now: () => Date = () => new Date()) {
  const objects = new Map<string, { bytes: Uint8Array; type: string; uploadedAt: Date }>();
  const store: ImageStore = {
    async put(key, bytes, type) {
      objects.set(key, { bytes: new Uint8Array(bytes), type, uploadedAt: now() });
    },
    async get(key) {
      const object = objects.get(key);
      if (!object) throw new MissingImageError(key);
      return new Uint8Array(object.bytes);
    },
    async delete(keys) {
      for (const key of keys) objects.delete(key);
    },
    async list() {
      return [...objects].map(([key, { uploadedAt }]) => ({ key, uploadedAt }));
    },
  };
  return { store, objects };
}
