import 'server-only';

import fs from 'node:fs';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { DATABASE_FILENAME, type DataSettings } from '../config/data-settings';
import { assertSafeDataSettings, resolveStoragePath } from '../storage/storage-paths';
import { assertStorageAvailable } from '../storage/storage-service';
import { StorageError, toStorageError } from '../storage/storage-error';

export const DATABASE_BUSY_TIMEOUT_MS = 5_000;

export function assertDatabaseFile(settings: DataSettings): void {
  assertSafeDataSettings(settings);
  const databasePath = resolveStoragePath(settings, `Database/${DATABASE_FILENAME}`);
  const entry = fs.lstatSync(databasePath);
  if (!entry.isFile() || entry.nlink !== 1) throw new StorageError('STORAGE_UNSAFE_PATH');
  for (const suffix of ['-wal', '-shm', '-journal']) {
    const sidecar = `${databasePath}${suffix}`;
    // Missing sidecars are normal. An existing sidecar must never be a link.
    try {
      const info = fs.lstatSync(sidecar);
      if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) {
        throw new StorageError('STORAGE_UNSAFE_PATH');
      }
    } catch (error) {
      if (!(typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT')) {
        throw toStorageError(error);
      }
    }
  }
}

/** Writable connections are explicit and require a previously initialized file. */
export function openDatabase(settings: DataSettings) {
  let sqlite: Database.Database | undefined;
  try {
    assertStorageAvailable(settings);
    assertDatabaseFile(settings);
    sqlite = new Database(settings.databasePath, {
      fileMustExist: true,
      timeout: DATABASE_BUSY_TIMEOUT_MS,
    });
    sqlite.pragma('foreign_keys = ON');
    sqlite.pragma(`busy_timeout = ${DATABASE_BUSY_TIMEOUT_MS}`);
    sqlite.pragma('trusted_schema = OFF');
    sqlite.pragma('synchronous = FULL');
    const journal = sqlite.pragma('journal_mode = WAL', { simple: true });
    if (journal !== 'wal') throw new StorageError('DATABASE_UNAVAILABLE');
    const database = drizzle(sqlite);
    const connection = sqlite;
    return { sqlite: connection, database, close: () => connection.close() };
  } catch (error) {
    sqlite?.close();
    throw toStorageError(error);
  }
}
