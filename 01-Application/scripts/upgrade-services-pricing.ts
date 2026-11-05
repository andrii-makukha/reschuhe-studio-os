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
import { PRICING_TABLE_NAMES } from '../src/server/service-pricing/schema';
import { assertDatabaseFile, DATABASE_BUSY_TIMEOUT_MS } from '../src/server/database/database-connection';

const versionTwoTables = [
  'application_metadata', 'schema_migrations', 'employee_accounts', 'password_credentials', 'employee_roles',
  'employee_sessions', 'access_rate_buckets', 'access_hash_leases', 'access_security_events', 'access_commands',
  'customer_accounts', 'private_customers', 'organizations', 'organization_units', 'organization_contacts',
  'customer_sequences', 'customer_commands', 'customer_events',
] as const;
const versionThreeTables = [...versionTwoTables, 'orders', 'order_items', 'assets', 'work_lots', 'active_asset_visits', 'order_number_counters', 'order_commands', 'order_events'] as const;
function readMaintenanceState(settings: DataSettings, preserveThrough?: 3 | 4) {
  const environment = readAccessEnvironment(settings);
  assertDatabaseFile(settings);
  const sqlite = new Database(settings.databasePath, { readonly: true, fileMustExist: true, timeout: DATABASE_BUSY_TIMEOUT_MS });
  try {
    sqlite.pragma('query_only=ON'); sqlite.pragma('foreign_keys=ON'); sqlite.pragma('trusted_schema=OFF');
    return sqlite.transaction(() => {
      const schemaVersion = assertCompatibleApplicationSchema(sqlite, environment);
      if (schemaVersion !== 3 && schemaVersion !== 4) throw new Error('SCHEMA_THREE_OR_FOUR_REQUIRED');
      const preservedVersion = preserveThrough ?? (schemaVersion as 3 | 4);
      if (schemaVersion < preservedVersion || sqlite.pragma('integrity_check', { simple: true }) !== 'ok'
        || sqlite.prepare('PRAGMA foreign_key_check').all().length !== 0) throw new Error('INTEGRITY_VERIFICATION_FAILED');
      const tables = preservedVersion === 3 ? versionThreeTables : [...versionThreeTables, ...PRICING_TABLE_NAMES];
      const hash = createHash('sha256'), counts: Record<string, number> = {};
      for (const table of tables) {
        // Metadata identity and bootstrap must remain exact; only its schema_version is expected to advance.
        const sql = table === 'application_metadata'
          ? 'SELECT singleton,dataset_id,environment,bootstrap_completed,created_at FROM application_metadata'
          : table === 'schema_migrations' ? `SELECT * FROM schema_migrations WHERE version<=${preservedVersion}` : `SELECT * FROM ${table}`;
        const rows = sqlite.prepare(sql).all().map(row => JSON.stringify(row)).sort();
        hash.update(`${table}\0${rows.join('\n')}\0`); counts[table] = rows.length;
      }
      const metadata = sqlite.prepare<[], { singleton: number; dataset_id: string; environment: string; bootstrap_completed: number; created_at: number }>(
        'SELECT singleton,dataset_id,environment,bootstrap_completed,created_at FROM application_metadata WHERE singleton=1',
      ).get();
      if (!metadata) throw new Error('METADATA_VERIFICATION_FAILED');
      return { environment, schemaVersion, preservedVersion, counts, preservedRowsDigest: hash.digest('hex'), metadata };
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
    // The operator first stops the verified project-owned preview. This CLI never kills a process.
    const before = readMaintenanceState(settings);
    const backup = await backupApplicationDatabase(settings);
    if (!backup.restoreVerified || backup.schemaVersion !== before.schemaVersion || backup.datasetId !== environment.datasetId) {
      throw new Error('BACKUP_VERIFICATION_FAILED');
    }
    // Maintenance remains explicit and follows verified online backup plus isolated restore.
    const migration = migrateApplicationDatabase(settings);
    const after = readMaintenanceState(settings, before.preservedVersion);
    const previousRowsPreserved = before.preservedRowsDigest === after.preservedRowsDigest
      && JSON.stringify(before.counts) === JSON.stringify(after.counts);
    const metadataPreserved = JSON.stringify(before.metadata) === JSON.stringify(after.metadata);
    if (!previousRowsPreserved || !metadataPreserved || after.schemaVersion !== CURRENT_DATABASE_SCHEMA_VERSION) {
      throw new Error('PRESERVATION_VERIFICATION_FAILED');
    }
    const projectRoot = path.dirname(settings.applicationRoot);
    console.info(JSON.stringify({
      operation: 'services-pricing-upgrade', environment: environment.environment, datasetId: environment.datasetId,
      schemaBefore: before.schemaVersion, schemaAfter: after.schemaVersion, migration,
      backup: { path: path.relative(projectRoot, backup.backupPath), manifest: path.relative(projectRoot, backup.manifestPath), sha256: backup.sha256, restoreVerified: backup.restoreVerified },
      previousTableCounts: after.counts, previousRowsPreserved, metadataPreserved,
      previousMigrationRecordsPreserved: previousRowsPreserved, bootstrapCompleted: after.metadata.bootstrap_completed === 1,
      integrity: 'ok', foreignKeyViolations: 0,
    }, null, 2));
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
      ? error.code : 'SERVICES_PRICING_UPGRADE_FAILED';
    console.error(`${code}: Services pricing upgrade could not be verified. Keep the dataset and verified backup for controlled recovery. No administrator bootstrap, customer seed, order seed or catalog seed was requested.`);
    process.exitCode = 1;
  }
}
// Importing this module performs no maintenance, reads no dataset and does not load environment files.
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) await main();
