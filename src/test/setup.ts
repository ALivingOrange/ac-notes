// Runs before every test file. fake-indexeddb must load before Dexie so the
// database opens against the in-memory IndexedDB.
import 'fake-indexeddb/auto';
import { beforeEach } from 'vitest';
import { db } from '../db/database';

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
});
