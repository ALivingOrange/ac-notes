import { afterEach, describe, expect, it, vi } from 'vitest';
import { relayMailer } from '../src/mailer.js';

const URL = 'https://script.google.com/macros/s/abc/exec';
const EMAIL = { to: 'volo@example.com', subject: 'Hello', text: 'A link' };

function answer(body: unknown, status = 200) {
  const fetchMock = vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status })));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the email relay mailer', () => {
  it('posts the email with the secret', async () => {
    const fetchMock = answer({ ok: true });
    await relayMailer(URL, 's3cret').send(EMAIL);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(URL);
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ secret: 's3cret', ...EMAIL });
  });

  it('throws when the script says it failed, though it answers 200', async () => {
    answer({ ok: false, error: 'wrong secret' });
    await expect(relayMailer(URL, 'wrong').send(EMAIL)).rejects.toThrow('wrong secret');
  });

  it('throws when the answer isn’t the script’s', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('<html>Sign in</html>', { status: 200 })));
    await expect(relayMailer(URL, 's3cret').send(EMAIL)).rejects.toThrow('no answer it could read');
  });
});
