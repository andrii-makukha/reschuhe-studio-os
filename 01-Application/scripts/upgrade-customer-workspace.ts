import nextEnvironment from '@next/env';
import Database from 'better-sqlite3';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import type { DataSettings } from '../src/server/config/data-settings';
import { getDataSettings } from '../src/server/config/data-settings';
import { assertAccessEnvironmentLocation, readAccessEnvironment } from '../src/server/config/data-environment';
import { assertCompatibleApplicationSchema, CURRENT_DATABASE_SCHEMA_VERSION, migrateApplicationDatabase } from '../src/server/database/application-migrations';
import { backupApplicationDatabase } from '../src/server/database/access-backup';
import { assertDatabaseFile, DATABASE_BUSY_TIMEOUT_MS } from '../src/server/database/database-connection';

const staffTables = {
  employee_accounts: 'id', password_credentials: 'employee_id', employee_roles: 'employee_id,role',
  employee_sessions: 'id', access_rate_buckets: 'id', access_hash_leases: 'id',
  access_security_events: 'id', access_commands: 'actor_id,operation,command_id',
} as const;
function readMaintenanceState(settings: DataSettings) {
  const environment = readAccessEnvironment(settings);
  assertDatabaseFile(settings);
  const sqlite = new Database(settings.databasePath, { readonly: true, fileMustExist: true, timeout: DATABASE_BUSY_TIMEOUT_MS });
  try {
    sqlite.pragma('query_only=ON'); sqlite.pragma('foreign_keys=ON'); sqlite.pragma('trusted_schema=OFF');
    return sqlite.transaction(() => {
      const schemaVersion = assertCompatibleApplicationSchema(sqlite, environment);
      if (sqlite.pragma('integrity_check', { simple: true }) !== 'ok' || sqlite.prepare('PRAGMA foreign_key_check').all().length !== 0) {
        throw new Error('INTEGRITY_VERIFICATION_FAILED');
      }
      const hash = createHash('sha256'), counts: Record<string, number> = {};
      for (const [table, order] of Object.entries(staffTables)) {
        hash.update(`${table}\0`); let count = 0;
        for (const row of sqlite.prepare(`SELECT * FROM ${table} ORDER BY ${order}`).iterate()) {
          hash.update(`${JSON.stringify(row)}\n`); count += 1;
        }
        counts[table] = count;
      }
      const metadata = sqlite.prepare<[], { dataset_id: string; environment: string; bootstrap_completed: number; created_at: number }>(
        'SELECT dataset_id,environment,bootstrap_completed,created_at FROM application_metadata WHERE singleton=1',
      ).get();
      if (!metadata) throw new Error('METADATA_VERIFICATION_FAILED');
      const migrationOne = sqlite.prepare('SELECT version,checksum,applied_at FROM schema_migrations WHERE version=1').get();
      const customerCount = schemaVersion >= 2 ? sqlite.prepare<[], { total: number }>('SELECT COUNT(*) AS total FROM customer_accounts').get()?.total : 0;
      return { environment, schemaVersion, counts, staffDigest: hash.digest('hex'), metadata, migrationOne, customerCount: customerCount ?? 0 };
    }).deferred();
  } finally { sqlite.close(); }
}
async function main(): Promise<void> {
  try {
    if (process.argv.slice(2).length) throw new Error('INVALID_ARGUMENTS');
    nextEnvironment.loadEnvConfig(process.cwd());
    const settings = getDataSettings();
    assertAccessEnvironmentLocation(settings, 'development');
    const environment = readAccessEnvironment(settings);
    if (environment.environment !== 'development') throw new Error('DEVELOPMENT_REQUIRED');
    // The operator controls the verified owned preview; this script never kills a process.
    const before = readMaintenanceState(settings);
    const backup = await backupApplicationDatabase(settings);
    if (!backup.restoreVerified || backup.schemaVersion !== before.schemaVersion || backup.datasetId !== environment.datasetId) {
      throw new Error('BACKUP_VERIFICATION_FAILED');
    }
    const migration = migrateApplicationDatabase(settings);
    const after = readMaintenanceState(settings);
    const staffPreserved = before.staffDigest === after.staffDigest && JSON.stringify(before.counts) === JSON.stringify(after.counts);
    const metadataPreserved = JSON.stringify(before.metadata) === JSON.stringify(after.metadata);
    const firstMigrationPreserved = JSON.stringify(before.migrationOne) === JSON.stringify(after.migrationOne);
    if (!staffPreserved || !metadataPreserved || !firstMigrationPreserved || after.schemaVersion !== CURRENT_DATABASE_SCHEMA_VERSION) {
      throw new Error('PRESERVATION_VERIFICATION_FAILED');
    }
    const projectRoot = path.dirname(settings.applicationRoot);
    console.info(JSON.stringify({
      operation: 'customer-workspace-upgrade', environment: environment.environment, datasetId: environment.datasetId,
      schemaBefore: before.schemaVersion, schemaAfter: after.schemaVersion, migration,
      backup: { path: path.relative(projectRoot, backup.backupPath), manifest: path.relative(projectRoot, backup.manifestPath), sha256: backup.sha256, restoreVerified: backup.restoreVerified },
      staffCounts: after.counts, staffPreserved, metadataPreserved, firstMigrationPreserved,
      bootstrapCompleted: after.metadata.bootstrap_completed === 1, customerCount: after.customerCount,
      integrity: 'ok', foreignKeyViolations: 0,
    }, null, 2));
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
      ? error.code : 'CUSTOMER_UPGRADE_FAILED';
    console.error(`${code}: Customer upgrade could not be verified. Keep the storage and any verified backup for controlled recovery. No administrator bootstrap or customer seed was requested.`);
    process.exitCode = 1;
  }
}
// Importing this CLI never performs maintenance. Only its explicit process entry invokes main.
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) await main();
