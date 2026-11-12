import nextEnvironment from '@next/env';
nextEnvironment.loadEnvConfig(process.cwd());
const { getDataSettings } = await import('../src/server/config/data-settings');
const { initializeAccessEnvironment, assertAccessEnvironmentLocation } = await import('../src/server/config/data-environment');
const { backupAccessDatabase } = await import('../src/server/database/access-backup');
const { migrateStaffAccess } = await import('../src/server/database/access-migrations');
const { openReadonlyAccessDatabase } = await import('../src/server/database/access-database');
try {
  if (process.argv.slice(2).length) throw new Error('INVALID_ARGUMENTS');
  const settings = getDataSettings();
  assertAccessEnvironmentLocation(settings, 'development');
  // The backup helper validates the known legacy development dataset before opening it.
  const backup = await backupAccessDatabase(settings);
  if (!backup.restoreVerified) throw new Error('BACKUP_NOT_VERIFIED');
  if(backup.schemaVersion>0 && backup.schemaVersion!==(await import('../src/server/database/application-migrations')).CURRENT_DATABASE_SCHEMA_VERSION) throw new Error('USE_EXPLICIT_WORKSPACE_UPGRADE');
  initializeAccessEnvironment(settings, 'development');
  migrateStaffAccess(settings);
  const connection = openReadonlyAccessDatabase(settings);
  let bootstrapped: boolean;
  try {
    const metadata = connection.sqlite.prepare<[], { bootstrap_completed: number }>('SELECT bootstrap_completed FROM application_metadata WHERE singleton=1').get();
    bootstrapped = metadata?.bootstrap_completed === 1;
  } finally { connection.close(); }
  console.info(bootstrapped
    ? 'Staff storage prepared. A SQLite backup was restored and checked. Administrator setup was already completed; existing accounts and passwords were preserved.'
    : 'Staff storage prepared. A SQLite backup was restored and checked. First administrator requires separate local hidden-input setup.');
} catch (error) {
  const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : 'STAFF_PREPARATION_FAILED';
  console.error(`${code}: Staff preparation did not complete. Existing data was preserved; inspect the controlled recovery instructions.`);
  process.exitCode = 1;
}
