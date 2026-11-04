import 'server-only';

import fs from 'node:fs';
import Database from 'better-sqlite3';
import type { DataSettings } from '../config/data-settings';
import { assertDatabaseFile } from './database-connection';
import { hasAccessEnvironmentMarker } from '../config/data-environment';
import { openReadonlyAccessDatabase } from './access-database';

// Unmarked Stage00 files retain their bounded, non-mutating legacy check.
// Marked staff datasets use a live guarded SQLite reader, including committed WAL.
export const DATABASE_HEALTH_MAX_BYTES = 16 * 1024 * 1024;

function hasPendingJournal(databasePath: string): boolean {
  return ['-wal', '-journal'].some((suffix) => {
    try {
      return fs.lstatSync(`${databasePath}${suffix}`).size > 0;
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT') {
        return false;
      }
      throw error;
    }
  });
}

/**
 * A conservative, non-mutating check for the closed Stage 00 database.
 * Opening SQLite readonly in WAL mode can still create -shm/-wal on disk.
 * Instead verify a bounded in-memory snapshot and refuse pending journal data.
 */
export function checkDatabaseHealth(settings: DataSettings): boolean {
  let sqlite: Database.Database | undefined;
  let descriptor: number | undefined;
  try {
    if (hasAccessEnvironmentMarker(settings)) {
      const connection = openReadonlyAccessDatabase(settings);
      try {
        return connection.sqlite.pragma('quick_check(1)', { simple: true }) === 'ok'
          && connection.sqlite.prepare('PRAGMA foreign_key_check').all().length === 0;
      } finally { connection.close(); }
    }
    assertDatabaseFile(settings);
    if (hasPendingJournal(settings.databasePath)) return false;
    descriptor = fs.openSync(settings.databasePath, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    const before = fs.fstatSync(descriptor);
    if (!before.isFile() || before.size < 100 || before.size > DATABASE_HEALTH_MAX_BYTES) return false;
    const snapshot = fs.readFileSync(descriptor);
    const after = fs.fstatSync(descriptor);
    if (before.size !== after.size || before.mtimeMs !== after.mtimeMs
      || hasPendingJournal(settings.databasePath)) return false;
    if (snapshot.subarray(0, 16).toString('ascii') !== 'SQLite format 3\0') return false;
    // File-format bytes 18/19 describe WAL vs rollback access. Only this memory
    // copy is normalized: a serialized memory database has no external WAL file.
    if ((snapshot[18] !== 1 && snapshot[18] !== 2)
      || (snapshot[19] !== 1 && snapshot[19] !== 2)) return false;
    snapshot[18] = 1;
    snapshot[19] = 1;
    sqlite = new Database(snapshot, { readonly: true });
    sqlite.pragma('query_only = ON');
    sqlite.pragma('trusted_schema = OFF');
    return sqlite.pragma('quick_check(1)', { simple: true }) === 'ok';
  } catch {
    return false;
  } finally {
    sqlite?.close();
    if (descriptor !== undefined) fs.closeSync(descriptor);
  }
}
