import 'server-only';

import Database from 'better-sqlite3';
import type { DataSettings } from '../config/data-settings';
import { readAccessEnvironment, toAccessStorageError } from '../config/data-environment';
import { assertDatabaseFile, DATABASE_BUSY_TIMEOUT_MS, openDatabase } from './database-connection';
import { assertCompatibleAccessSchema } from './access-migrations';

/** Live readonly connection sees committed WAL; never initializes storage or a schema. */
export function openReadonlyAccessDatabase(settings: DataSettings) {
  let sqlite: Database.Database | undefined;
  try {
    const environment = readAccessEnvironment(settings);
    assertDatabaseFile(settings);
    sqlite = new Database(settings.databasePath, { readonly: true, fileMustExist: true, timeout: DATABASE_BUSY_TIMEOUT_MS });
    sqlite.pragma('query_only = ON');
    sqlite.pragma('foreign_keys = ON');
    sqlite.pragma('trusted_schema = OFF');
    sqlite.pragma(`busy_timeout = ${DATABASE_BUSY_TIMEOUT_MS}`);
    assertCompatibleAccessSchema(sqlite, environment);
    const connection = sqlite;
    return { sqlite: connection, environment, close: () => connection.close() };
  } catch (error) { sqlite?.close(); throw toAccessStorageError(error); }
}

/** Auth connections require both the immutable dataset marker and compatible database metadata. */
export function openAccessDatabase(settings: DataSettings) {
  let writable: ReturnType<typeof openDatabase> | undefined;
  try {
    const preflight = openReadonlyAccessDatabase(settings);
    const environment = preflight.environment;
    preflight.close();
    writable = openDatabase(settings);
    assertCompatibleAccessSchema(writable.sqlite, environment);
    const connection = writable;
    return { sqlite: connection.sqlite, environment, close: () => connection.close() };
  } catch (error) { writable?.close(); throw toAccessStorageError(error); }
}
