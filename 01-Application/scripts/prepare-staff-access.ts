import nextEnvironment from '@next/env';
nextEnvironment.loadEnvConfig(process.cwd());
const { getDataSettings } = await import('../src/server/config/data-settings');
const { initializeAccessEnvironment, assertAccessEnvironmentLocation } = await import('../src/server/config/data-environment');
const { backupAccessDatabase } = await import('../src/server/database/access-backup');
const { migrateStaffAccess } = await import('../src/server/database/access-migrations');
try {
  if (process.argv.slice(2).length) throw new Error('INVALID_ARGUMENTS');
  const settings = getDataSettings();
  assertAccessEnvironmentLocation(settings, 'development');
  // The backup helper validates the known legacy development dataset before opening it.
  const backup = await backupAccessDatabase(settings);
  if (!backup.restoreVerified) throw new Error('BACKUP_NOT_VERIFIED');
  initializeAccessEnvironment(settings, 'development');
  migrateStaffAccess(settings);
  console.info('Staff storage prepared. A SQLite backup was restored and checked. First administrator still requires local hidden-input setup.');
} catch (error) {
  const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : 'STAFF_PREPARATION_FAILED';
  console.error(`${code}: Staff preparation did not complete. Existing data was preserved; inspect the controlled recovery instructions.`);
  process.exitCode = 1;
}
