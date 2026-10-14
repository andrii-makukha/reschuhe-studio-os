import 'server-only';

import fs from 'node:fs';
import { DATABASE_FILENAME, getDataSettings, type DataSettings } from '../config/data-settings';
import { initializeStorageDirectories } from '../storage/storage-service';
import { resolveStoragePath } from '../storage/storage-paths';
import { toStorageError } from '../storage/storage-error';
import { openDatabase } from './database-connection';

/** The caller must explicitly request initialization; never called by rendering/builds. */
export function initializeStorage(settings: DataSettings = getDataSettings()): 'created' | 'existing' {
  try {
    initializeStorageDirectories(settings);
    const databasePath = resolveStoragePath(settings, `Database/${DATABASE_FILENAME}`);
    let descriptor: number;
    try {
      descriptor = fs.openSync(databasePath, 'wx', 0o600);
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'EEXIST') {
        // Preserve every existing byte, even if the file is incomplete or invalid.
        return 'existing';
      }
      throw error;
    }
    fs.closeSync(descriptor);
    const connection = openDatabase(settings);
    try {
      // Materialize a valid SQLite header while retaining user_version=0 and zero tables.
      connection.sqlite.pragma('user_version = 0');
    } finally {
      connection.close();
    }
    return 'created';
  } catch (error) {
    // Partial initialization remains in place for diagnosis; no automatic destructive cleanup.
    throw toStorageError(error);
  }
}
