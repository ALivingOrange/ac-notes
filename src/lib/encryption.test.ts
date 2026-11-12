import { describe, expect, it } from 'vitest';
import {
  CIPHERTEXT_PREFIX,
  createDataKey,
  decryptBytes,
  decryptText,
  DecryptionError,
  deriveAccountSecrets,
  deriveRecoverySecrets,
  encryptBytes,
  encryptText,
  KDF_ITERATIONS,
  KdfSettingsError,
  newKdfSalt,
  rewrapDataKey,
  unwrapDataKey,
  unwrapOldDataKey,
  wrapOldDataKey,
} from './encryption';

const CODE = '7KQ2-M9XD-A1B2-C3D4-E5F6-G7H8-J9K0-MNPQ';
const OTHER_CODE = '7KQ2-M9XD-A1B2-C3D4-E5F6-G7H8-J9K0-MNPR';
const PASSWORD = 'correct horse café';
const SALT = 'AAECAwQFBgcICQoLDA0ODw==';

/** A data key, wrapped for `CODE` under both places. Quick, since it skips the password's slow step. */
async function newWrappedKey() {
  const { wrapKey } = await deriveRecoverySecrets(CODE);
  return { wrapKey, ...(await createDataKey(wrapKey, wrapKey)) };
}

async function newDataKey(): Promise<CryptoKey> {
  return (await newWrappedKey()).dataKey;
}

async function opensTheSame(one: CryptoKey, other: CryptoKey): Promise<boolean> {
  const sealed = await encryptText(one, 'secret', 'place');
  return (await decryptText(other, sealed, 'place')) === 'secret';
}

describe('password secrets', () => {
  it('give a fixed login secret for a password, salt, and iterations', async () => {
    // A test vector, computed apart from this code: if this changes, nobody can log in or open their backups.
    const { loginSecret } = await deriveAccountSecrets(PASSWORD, SALT, KDF_ITERATIONS);
    expect(KDF_ITERATIONS).toBe(600_000);
    expect(loginSecret).toBe('713d1beaef8c0502a57df374130dca444a3bee8bccecb7d8ecaed51c734f3432');
  });

  it('treat the same password typed as different characters alike', async () => {
    const composed = await deriveAccountSecrets('café', SALT, KDF_ITERATIONS);
    const decomposed = await deriveAccountSecrets('cafe\u0301', SALT, KDF_ITERATIONS);
    expect(decomposed.loginSecret).toBe(composed.loginSecret);
  });

  it('differ with the password and the salt', async () => {
    const { loginSecret } = await deriveAccountSecrets(PASSWORD, SALT, KDF_ITERATIONS);
    expect((await deriveAccountSecrets(`${PASSWORD}!`, SALT, KDF_ITERATIONS)).loginSecret).not.toBe(loginSecret);
    expect((await deriveAccountSecrets(PASSWORD, newKdfSalt(), KDF_ITERATIONS)).loginSecret).not.toBe(loginSecret);
  });

  it('refuse settings a server could use to weaken the password or hang the browser', async () => {
    for (const iterations of [0, 1, KDF_ITERATIONS - 1, 10_000_001, 1.5, Number.NaN]) {
      await expect(deriveAccountSecrets(PASSWORD, SALT, iterations)).rejects.toThrow(KdfSettingsError);
    }
    for (const salt of ['', 'AAAA', '!!!', `${SALT}${SALT}`]) {
      await expect(deriveAccountSecrets(PASSWORD, salt, KDF_ITERATIONS)).rejects.toThrow(KdfSettingsError);
    }
  });

  it('make a wrap key the login secret can’t stand in for', async () => {
    const { loginSecret, wrapKey } = await deriveAccountSecrets(PASSWORD, SALT, KDF_ITERATIONS);
    expect(wrapKey.extractable).toBe(false);
    const { wrappedDataKey } = await createDataKey(wrapKey, wrapKey);

    // What the server has (the login secret), tried directly as the key.
    const bytes = Uint8Array.from(loginSecret.match(/../g) ?? [], (hex) => Number.parseInt(hex, 16));
    const fromServer = await crypto.subtle.importKey('raw', bytes, 'AES-GCM', false, ['decrypt']);
    await expect(unwrapDataKey(fromServer, wrappedDataKey, 'password')).rejects.toThrow(DecryptionError);
  });
});

describe('recovery secrets', () => {
  it('give a fixed proof for a code, however it is typed', async () => {
    // A test vector, computed apart from this code: if this changes, every recovery code stops working.
    const { recoveryProof } = await deriveRecoverySecrets(CODE);
    expect(recoveryProof).toBe('36c67862feb253bb1508ae18edeba42e2b42c6a429a6eb266dc0c70c8bad017c');
    expect((await deriveRecoverySecrets(CODE.toLowerCase().replace(/-/g, ' '))).recoveryProof).toBe(recoveryProof);
    expect((await deriveRecoverySecrets(OTHER_CODE)).recoveryProof).not.toBe(recoveryProof);
  });

  it('refuse something that isn’t a code', async () => {
    await expect(deriveRecoverySecrets('hello')).rejects.toThrow();
  });
});

describe('data keys', () => {
  it('unwrap with the password and with the recovery code, and not with anything else', async () => {
    const password = await deriveAccountSecrets(PASSWORD, SALT, KDF_ITERATIONS);
    const recovery = await deriveRecoverySecrets(CODE);
    const { dataKey, wrappedDataKey, recoveryWrappedDataKey } = await createDataKey(password.wrapKey, recovery.wrapKey);
    expect(wrappedDataKey.startsWith(CIPHERTEXT_PREFIX)).toBe(true);
    expect(recoveryWrappedDataKey.startsWith(CIPHERTEXT_PREFIX)).toBe(true);

    expect(await opensTheSame(dataKey, await unwrapDataKey(password.wrapKey, wrappedDataKey, 'password'))).toBe(true);
    expect(await opensTheSame(dataKey, await unwrapDataKey(recovery.wrapKey, recoveryWrappedDataKey, 'recovery'))).toBe(
      true,
    );

    const { wrapKey: otherKey } = await deriveRecoverySecrets(OTHER_CODE);
    await expect(unwrapDataKey(otherKey, recoveryWrappedDataKey, 'recovery')).rejects.toThrow(DecryptionError);
    await expect(unwrapDataKey(recovery.wrapKey, wrappedDataKey, 'recovery')).rejects.toThrow(DecryptionError);
  });

  it('can’t have their two wrapped copies swapped, even under the same wrap key', async () => {
    const { wrapKey, wrappedDataKey, recoveryWrappedDataKey } = await newWrappedKey();
    await expect(unwrapDataKey(wrapKey, wrappedDataKey, 'recovery')).rejects.toThrow(DecryptionError);
    await expect(unwrapDataKey(wrapKey, recoveryWrappedDataKey, 'password')).rejects.toThrow(DecryptionError);
  });

  it('can’t be read back out of the browser', async () => {
    const dataKey = await newDataKey();
    expect(dataKey.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('raw', dataKey)).rejects.toThrow();
  });

  it('stay the same when wrapped again for a new secret, so backups needn’t be re-encrypted', async () => {
    const { dataKey, wrapKey, recoveryWrappedDataKey } = await newWrappedKey();
    const { wrapKey: newKey } = await deriveRecoverySecrets(OTHER_CODE);

    const rewrapped = await rewrapDataKey(
      recoveryWrappedDataKey,
      { wrapKey, wrap: 'recovery' },
      { wrapKey: newKey, wrap: 'password' },
    );

    expect(await opensTheSame(dataKey, await unwrapDataKey(newKey, rewrapped, 'password'))).toBe(true);
    await expect(unwrapDataKey(wrapKey, rewrapped, 'password')).rejects.toThrow(DecryptionError);
  });

  it('can’t be wrapped again without the secret that opens them', async () => {
    const { recoveryWrappedDataKey } = await newWrappedKey();
    const { wrapKey: otherKey } = await deriveRecoverySecrets(OTHER_CODE);
    await expect(
      rewrapDataKey(
        recoveryWrappedDataKey,
        { wrapKey: otherKey, wrap: 'recovery' },
        { wrapKey: otherKey, wrap: 'password' },
      ),
    ).rejects.toThrow(DecryptionError);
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

describe('an old data key', () => {
  it('opens again, with the old code once, then with the newest key, as the same key', async () => {
    const old = await newWrappedKey();
    const newest = await newDataKey();

    const wrapped = await wrapOldDataKey(newest, old.recoveryWrappedDataKey, old.wrapKey, 1);

    expect(wrapped.startsWith(CIPHERTEXT_PREFIX)).toBe(true);
    expect(await opensTheSame(old.dataKey, await unwrapOldDataKey(newest, wrapped, 1))).toBe(true);
  });

  it('opens only with the newest key, for its own number, and never as another copy', async () => {
    const old = await newWrappedKey();
    const newest = await newDataKey();
    const wrapped = await wrapOldDataKey(newest, old.recoveryWrappedDataKey, old.wrapKey, 4);

    await expect(unwrapOldDataKey(newest, wrapped, 5)).rejects.toThrow(DecryptionError);
    await expect(unwrapOldDataKey(await newDataKey(), wrapped, 4)).rejects.toThrow(DecryptionError);
    // The newest key's own copies can't stand in for it, nor it for them.
    const { wrapKey } = await deriveRecoverySecrets(CODE);
    await expect(unwrapOldDataKey(newest, old.recoveryWrappedDataKey, 4)).rejects.toThrow(DecryptionError);
    await expect(unwrapDataKey(wrapKey, wrapped, 'recovery')).rejects.toThrow(DecryptionError);
  });

  it('can’t be wrapped by the newest key without the old code', async () => {
    const old = await newWrappedKey();
    const { wrapKey: wrongCode } = await deriveRecoverySecrets(OTHER_CODE);
    await expect(wrapOldDataKey(await newDataKey(), old.recoveryWrappedDataKey, wrongCode, 1)).rejects.toThrow(
      DecryptionError,
    );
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
