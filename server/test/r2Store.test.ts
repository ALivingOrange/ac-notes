// The R2 image store's requests, against a fake fetch (no real bucket).

import { describe, expect, it } from 'vitest';
import { createR2Store, MissingImageError } from '../src/imageStore.js';

const config = { accountId: 'acct', accessKeyId: 'AKID', secretAccessKey: 'secret', bucket: 'ac-notes-images' };
const BUCKET_URL = 'https://acct.r2.cloudflarestorage.com/ac-notes-images';

/** A fetch that records each request and answers with the next of `responses`. */
function fakeFetch(...responses: Response[]) {
  const requests: Request[] = [];
  const fetchFn = async (input: string | URL | Request, init?: RequestInit) => {
    requests.push(new Request(input, init));
    const response = responses.shift();
    if (!response) throw new Error('unexpected request');
    return response;
  };
  return { requests, fetchFn: fetchFn as typeof fetch };
}

/** One page of a ListObjectsV2 answer. */
function listPage(objects: { key: string; modified: string }[], nextToken?: string): Response {
  const contents = objects
    .map(({ key, modified }) => `<Contents><Key>${key}</Key><LastModified>${modified}</LastModified></Contents>`)
    .join('');
  const more = nextToken === undefined ? '' : `<NextContinuationToken>${nextToken}</NextContinuationToken>`;
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><IsTruncated>${nextToken !== undefined}</IsTruncated>` +
      `${contents}${more}</ListBucketResult>`,
  );
}

describe('the R2 image store', () => {
  it('puts an object with its type, signed for S3', async () => {
    const { requests, fetchFn } = fakeFetch(new Response(null, { status: 200 }));
    await createR2Store(config, fetchFn).put('owner/campaign/upload/image', new Uint8Array([1, 2, 3]), 'image/png');

    const [request] = requests;
    expect(request?.method).toBe('PUT');
    expect(request?.url).toBe(`${BUCKET_URL}/owner/campaign/upload/image`);
    expect(request?.headers.get('Content-Type')).toBe('image/png');
    expect(request?.headers.get('Authorization')).toMatch(/^AWS4-HMAC-SHA256 Credential=AKID\/\d{8}\/auto\/s3\//);
    expect(new Uint8Array(await request!.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('gets an object, and says when it is missing', async () => {
    const { fetchFn } = fakeFetch(new Response(new Uint8Array([9, 8])), new Response('', { status: 404 }));
    const store = createR2Store(config, fetchFn);
    expect(await store.get('a/b')).toEqual(new Uint8Array([9, 8]));
    await expect(store.get('a/c')).rejects.toBeInstanceOf(MissingImageError);
  });

  it('deletes objects one by one, skipping ones already gone', async () => {
    const { requests, fetchFn } = fakeFetch(new Response(null, { status: 204 }), new Response('', { status: 404 }));
    await createR2Store(config, fetchFn).delete(['a/1', 'a/2']);
    expect(requests.map((request) => `${request.method} ${request.url}`).sort()).toEqual([
      `DELETE ${BUCKET_URL}/a/1`,
      `DELETE ${BUCKET_URL}/a/2`,
    ]);
  });

  it('lists every page of objects', async () => {
    const { requests, fetchFn } = fakeFetch(
      listPage([{ key: 'a/1', modified: '2026-11-01T10:00:00.000Z' }], 'next&amp;token'),
      listPage([{ key: 'a/2', modified: '2026-11-02T10:00:00.000Z' }]),
    );
    expect(await createR2Store(config, fetchFn).list()).toEqual([
      { key: 'a/1', uploadedAt: new Date('2026-11-01T10:00:00.000Z') },
      { key: 'a/2', uploadedAt: new Date('2026-11-02T10:00:00.000Z') },
    ]);
    expect(new URL(requests[0]!.url).searchParams.get('continuation-token')).toBeNull();
    expect(new URL(requests[1]!.url).searchParams.get('continuation-token')).toBe('next&token');
  });

  it('throws with R2’s message when a request fails', async () => {
    const error = '<Error><Code>AccessDenied</Code><Message>Access Denied</Message></Error>';
    const { fetchFn } = fakeFetch(new Response(error, { status: 403 }));
    await expect(createR2Store(config, fetchFn).put('a/1', new Uint8Array(), 'image/png')).rejects.toThrow(
      'R2 answered 403 to PUT https://acct.r2.cloudflarestorage.com/ac-notes-images/a/1. Access Denied',
    );
  });
});
