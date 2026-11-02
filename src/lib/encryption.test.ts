import { describe, expect, it } from 'vitest';
import {
  CIPHERTEXT_PREFIX,
  createDataKey,
  decryptBytes,
  decryptText,
  DecryptionError,
  deriveBackupKeySecrets,
  encryptBytes,
  encryptText,
  unwrapDataKey,
} from './encryption';

const KEY = '7KQ2-M9XD-A1B2-C3D4-E5F6-G7H8-J9K0-MNPQ';
const OTHER_KEY = '7KQ2-M9XD-A1B2-C3D4-E5F6-G7H8-J9K0-MNPR';

async function newDataKey(backupKey = KEY): Promise<CryptoKey> {
  const { wrapKey } = await deriveBackupKeySecrets(backupKey);
  return (await createDataKey(wrapKey)).dataKey;
}

describe('backup key secrets', () => {
  it('give a fixed login token for a key, however it is typed', async () => {
    // A test vector: if this changes, every existing backup key stops working.
    const { loginToken } = await deriveBackupKeySecrets(KEY);
    expect(loginToken).toBe('515fa88273286ffd3fef4ecc0564a740573e0be9dd537f64eb8d591be8825daf');
    expect((await deriveBackupKeySecrets(KEY.toLowerCase().replace(/-/g, ' '))).loginToken).toBe(loginToken);
    expect((await deriveBackupKeySecrets(OTHER_KEY)).loginToken).not.toBe(loginToken);
  });

  it('refuse something that isn’t a key', async () => {
    await expect(deriveBackupKeySecrets('hello')).rejects.toThrow();
  });
});

describe('data keys', () => {
  it('unwrap with the same backup key, and not with another', async () => {
    const { wrapKey } = await deriveBackupKeySecrets(KEY);
    const { dataKey, wrappedDataKey } = await createDataKey(wrapKey);
    expect(wrappedDataKey.startsWith(CIPHERTEXT_PREFIX)).toBe(true);

    const again = await unwrapDataKey((await deriveBackupKeySecrets(KEY)).wrapKey, wrappedDataKey);
    const sealed = await encryptText(dataKey, 'secret', 'place');
    expect(await decryptText(again, sealed, 'place')).toBe('secret');

    const { wrapKey: otherWrapKey } = await deriveBackupKeySecrets(OTHER_KEY);
    await expect(unwrapDataKey(otherWrapKey, wrappedDataKey)).rejects.toThrow(DecryptionError);
  });

  it('can’t be read back out of the browser', async () => {
    const dataKey = await newDataKey();
    expect(dataKey.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('raw', dataKey)).rejects.toThrow();
  });
});

describe('encrypted text', () => {
  it('round-trips, including non-ASCII and empty text', async () => {
    const key = await newDataKey();
    for (const text of ['', 'Waterdeep', 'Café “Yawning Portal” 🐉', 'x'.repeat(200_000)]) {
      const sealed = await encryptText(key, text, 'note:1:body');
      expect(sealed.startsWith(CIPHERTEXT_PREFIX)).toBe(true);
      expect(sealed).not.toContain(text || 'never');
      expect(await decryptText(key, sealed, 'note:1:body')).toBe(text);
    }
  });

  it('is different every time, even for the same text', async () => {
    const key = await newDataKey();
    expect(await encryptText(key, 'same', 'p')).not.toBe(await encryptText(key, 'same', 'p'));
  });

  it('only opens in the place it was made for, with the key it was made with', async () => {
    const key = await newDataKey();
    const sealed = await encryptText(key, 'secret', 'note:1:title');
    await expect(decryptText(key, sealed, 'note:2:title')).rejects.toThrow(DecryptionError);
    await expect(decryptText(await newDataKey(), sealed, 'note:1:title')).rejects.toThrow(DecryptionError);
  });

  it('refuses changed, damaged, or plain text', async () => {
    const key = await newDataKey();
    const sealed = await encryptText(key, 'secret', 'p');
    const flipped = sealed.slice(0, -4) + (sealed.slice(-4, -3) === 'A' ? 'B' : 'A') + sealed.slice(-3);
    for (const bad of [flipped, 'secret', CIPHERTEXT_PREFIX, `${CIPHERTEXT_PREFIX}!!!`, `${CIPHERTEXT_PREFIX}AAAA`]) {
      await expect(decryptText(key, bad, 'p')).rejects.toThrow(DecryptionError);
    }
  });
});

describe('encrypted bytes', () => {
  it('round-trip and only open in their place', async () => {
    const key = await newDataKey();
    const image = crypto.getRandomValues(new Uint8Array(5000));
    const sealed = await encryptBytes(key, image, 'image:1');
    expect(sealed.length).toBe(image.length + 12 + 16);
    expect(await decryptBytes(key, sealed, 'image:1')).toEqual(image);
    await expect(decryptBytes(key, sealed, 'image:2')).rejects.toThrow(DecryptionError);
    await expect(decryptBytes(key, sealed.subarray(0, 5), 'image:1')).rejects.toThrow(DecryptionError);
  });
});
