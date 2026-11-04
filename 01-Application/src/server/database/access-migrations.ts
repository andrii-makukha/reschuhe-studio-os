import 'server-only';

import { createHash } from 'node:crypto';
import Database from 'better-sqlite3';
import type { DataSettings } from '../config/data-settings';
import { AccessStorageError, readAccessEnvironment, toAccessStorageError, type AccessEnvironment } from '../config/data-environment';
import { STAFF_ACCESS_SCHEMA_SQL } from '../staff-access/schema';
import { assertDatabaseFile, DATABASE_BUSY_TIMEOUT_MS, openDatabase } from './database-connection';

export const STAFF_ACCESS_SCHEMA_VERSION = 1;
const ROOT_SCHEMA_SQL = `
CREATE TABLE application_metadata (
  singleton INTEGER PRIMARY KEY NOT NULL CHECK(singleton = 1),
  dataset_id TEXT NOT NULL,
  environment TEXT NOT NULL CHECK(environment IN ('development','test')),
  schema_version INTEGER NOT NULL CHECK(schema_version = 1),
  bootstrap_completed INTEGER NOT NULL DEFAULT 0 CHECK(bootstrap_completed IN (0,1)),
  created_at INTEGER NOT NULL
) STRICT;
CREATE TABLE schema_migrations (
  version INTEGER PRIMARY KEY NOT NULL,
  checksum TEXT NOT NULL,
  applied_at INTEGER NOT NULL
) STRICT;
`;
export const STAFF_ACCESS_MIGRATION_CHECKSUM = createHash('sha256')
  .update(ROOT_SCHEMA_SQL).update(STAFF_ACCESS_SCHEMA_SQL).digest('hex');

interface MetadataRow {
  dataset_id: string;
  environment: string;
  schema_version: number;
  bootstrap_completed: number;
}
interface MigrationRow { version: number; checksum: string }

/** Checks only; it does not migrate, seed, repair, or change journal settings. */
export function assertCompatibleAccessSchema(sqlite: Database.Database, environment: AccessEnvironment): void {
  try {
    if (sqlite.pragma('user_version', { simple: true }) !== STAFF_ACCESS_SCHEMA_VERSION) {
      throw new AccessStorageError('SCHEMA_INCOMPATIBLE');
    }
    const metadata = sqlite.prepare<[], MetadataRow>(
      'SELECT dataset_id,environment,schema_version,bootstrap_completed FROM application_metadata WHERE singleton=1',
    ).get();
    const migrations = sqlite.prepare<[], MigrationRow>('SELECT version,checksum FROM schema_migrations ORDER BY version').all();
    const count = sqlite.prepare<[], { total: number }>('SELECT COUNT(*) AS total FROM application_metadata').get();
    if (!metadata || count?.total !== 1 || metadata.dataset_id !== environment.datasetId
      || metadata.environment !== environment.environment || metadata.schema_version !== STAFF_ACCESS_SCHEMA_VERSION
      || (metadata.bootstrap_completed !== 0 && metadata.bootstrap_completed !== 1)
      || migrations.length !== 1 || migrations[0]?.version !== STAFF_ACCESS_SCHEMA_VERSION
      || migrations[0]?.checksum !== STAFF_ACCESS_MIGRATION_CHECKSUM) {
      throw new AccessStorageError('SCHEMA_INCOMPATIBLE');
    }
    // Detect an accidentally removed auth table before a request reaches application logic.
    for (const table of ['employee_accounts', 'password_credentials', 'employee_roles', 'employee_sessions',
      'access_rate_buckets', 'access_hash_leases', 'access_security_events', 'access_commands']) {
      const entry = sqlite.prepare<[string], { name: string }>("SELECT name FROM sqlite_schema WHERE type='table' AND name=?").get(table);
      if (!entry) throw new AccessStorageError('SCHEMA_INCOMPATIBLE');
    }
  } catch (error) {
    if (error instanceof AccessStorageError) throw error;
    throw new AccessStorageError('SCHEMA_INCOMPATIBLE');
  }
}
function assertEmptyVersionZero(sqlite: Database.Database): void {
  if (sqlite.pragma('user_version', { simple: true }) !== 0
    || sqlite.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().length !== 0
    || sqlite.pragma('quick_check(1)', { simple: true }) !== 'ok') throw new AccessStorageError('SCHEMA_INCOMPATIBLE');
}

/** Explicit, forward-only migration. The caller verifies a backup before a development upgrade. */
export function migrateStaffAccess(settings: DataSettings): 'created' | 'existing' {
  let preflight: Database.Database | undefined;
  let connection: ReturnType<typeof openDatabase> | undefined;
  try {
    const environment = readAccessEnvironment(settings);
    assertDatabaseFile(settings);
    // Refuse unknown schemas before the writer can change journal mode or any persistent bytes.
    preflight = new Database(settings.databasePath, { readonly: true, fileMustExist: true, timeout: DATABASE_BUSY_TIMEOUT_MS });
    preflight.pragma('query_only = ON');
    preflight.pragma('foreign_keys = ON');
    preflight.pragma('trusted_schema = OFF');
    const version = preflight.pragma('user_version', { simple: true });
    if (version === STAFF_ACCESS_SCHEMA_VERSION) {
      assertCompatibleAccessSchema(preflight, environment);
      return 'existing';
    }
    assertEmptyVersionZero(preflight);
    preflight.close(); preflight = undefined;
    connection = openDatabase(settings);
    const sqlite = connection.sqlite;
    return sqlite.transaction((): 'created' | 'existing' => {
      // Another explicit process may have completed the migration after our preflight.
      if (sqlite.pragma('user_version', { simple: true }) === STAFF_ACCESS_SCHEMA_VERSION) {
        assertCompatibleAccessSchema(sqlite, environment);
        return 'existing';
      }
      assertEmptyVersionZero(sqlite);
      sqlite.exec(ROOT_SCHEMA_SQL + STAFF_ACCESS_SCHEMA_SQL);
      const now = Date.now();
      sqlite.prepare('INSERT INTO application_metadata(singleton,dataset_id,environment,schema_version,bootstrap_completed,created_at) VALUES(1,?,?,?,0,?)')
        .run(environment.datasetId, environment.environment, STAFF_ACCESS_SCHEMA_VERSION, now);
      sqlite.prepare('INSERT INTO schema_migrations(version,checksum,applied_at) VALUES(?,?,?)')
        .run(STAFF_ACCESS_SCHEMA_VERSION, STAFF_ACCESS_MIGRATION_CHECKSUM, now);
      sqlite.pragma(`user_version = ${STAFF_ACCESS_SCHEMA_VERSION}`);
      assertCompatibleAccessSchema(sqlite, environment);
      if (sqlite.prepare('PRAGMA foreign_key_check').all().length !== 0) throw new AccessStorageError('SCHEMA_INCOMPATIBLE');
      return 'created';
    }).immediate();
  } catch (error) { throw toAccessStorageError(error); }
  finally { preflight?.close(); connection?.close(); }
}
