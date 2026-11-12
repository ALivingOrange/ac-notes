// Keeps the data key that opens this browser's online backups, so a reload
// doesn't ask for the password. It is a non-extractable CryptoKey: the browser
// stores it, and scripts on this page can use it, but not read its bytes.
//
// It is the account's newest data key, kept with its number (keyGeneration),
// since each online backup names the key that encrypted it. An old key the
// account still holds isn't kept here: it is unwrapped with this one when a
// backup needs it (see cloudSync.ts).
//
// It belongs to one session: logging out forgets it, and a key left over from
// another session is never used. It is not a campaign record, so it isn't part
// of backups. If the browser won't store it (some private windows), it lasts
// until the page closes, and the app then asks for the password again.

import { db } from './database';

const ROW_ID = 'current';

/** A kept data key, and which of the account's keys it is. */
export interface KeptDataKey {
  key: CryptoKey;
  generation: number;
}

/** For when the database can't take it. */
let inMemory: ({ sessionToken: string } & KeptDataKey) | undefined;

export async function saveDataKey(sessionToken: string, key: CryptoKey, generation = 1): Promise<void> {
  inMemory = { sessionToken, key, generation };
  try {
    await db.dataKeys.put({ id: ROW_ID, sessionToken, key, generation });
  } catch (error) {
    console.warn('The browser wouldn’t store the key for online backups, so it lasts until this page closes.', error);
  }
}

/** The key saved for this session, with its number, or undefined if there is none. */
export async function loadKeptDataKey(sessionToken: string): Promise<KeptDataKey | undefined> {
  if (inMemory?.sessionToken === sessionToken) return { key: inMemory.key, generation: inMemory.generation };
  try {
    const row = await db.dataKeys.get(ROW_ID);
    return row?.sessionToken === sessionToken ? { key: row.key, generation: row.generation ?? 1 } : undefined;
  } catch {
    return undefined;
  }
}

/** The key saved for this session, or undefined if there is none. */
export async function loadDataKey(sessionToken: string): Promise<CryptoKey | undefined> {
  return (await loadKeptDataKey(sessionToken))?.key;
}

export async function forgetDataKey(): Promise<void> {
  inMemory = undefined;
  try {
    await db.dataKeys.delete(ROW_ID);
  } catch (error) {
    console.warn('The browser wouldn’t forget the key for online backups. It won’t be used again.', error);
  }
}
