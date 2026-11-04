// Keeps the data key that opens this browser's online backups, so a reload
// doesn't ask for the password. It is a non-extractable CryptoKey: the browser
// stores it, and scripts on this page can use it, but not read its bytes.
//
// It belongs to one session: logging out forgets it, and a key left over from
// another session is never used. It is not a campaign record, so it isn't part
// of backups. If the browser won't store it (some private windows), it lasts
// until the page closes, and the app then asks for the password again.

import { db } from './database';

const ROW_ID = 'current';

/** For when the database can't take it. */
let inMemory: { sessionToken: string; key: CryptoKey } | undefined;

export async function saveDataKey(sessionToken: string, key: CryptoKey): Promise<void> {
  inMemory = { sessionToken, key };
  try {
    await db.dataKeys.put({ id: ROW_ID, sessionToken, key });
  } catch (error) {
    console.warn('The browser wouldn’t store the key for online backups, so it lasts until this page closes.', error);
  }
}

/** The key saved for this session, or undefined if there is none. */
export async function loadDataKey(sessionToken: string): Promise<CryptoKey | undefined> {
  if (inMemory?.sessionToken === sessionToken) return inMemory.key;
  try {
    const row = await db.dataKeys.get(ROW_ID);
    return row?.sessionToken === sessionToken ? row.key : undefined;
  } catch {
    return undefined;
  }
}

export async function forgetDataKey(): Promise<void> {
  inMemory = undefined;
  try {
    await db.dataKeys.delete(ROW_ID);
  } catch (error) {
    console.warn('The browser wouldn’t forget the key for online backups. It won’t be used again.', error);
  }
}
