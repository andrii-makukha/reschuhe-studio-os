import nextEnvironment from '@next/env';

nextEnvironment.loadEnvConfig(process.cwd());
const { getDataSettings } = await import('../src/server/config/data-settings');
const { initializeStorage } = await import('../src/server/database/initialize-storage');
const { checkDatabaseHealth } = await import('../src/server/database/database-health');
const { toStorageError } = await import('../src/server/storage/storage-error');

try {
  const settings = getDataSettings();
  const result = initializeStorage(settings);
  if (!checkDatabaseHealth(settings)) {
    console.error('DATABASE_UNAVAILABLE: Existing database was preserved. Inspect it before continuing.');
    process.exitCode = 1;
  } else {
    console.info(result === 'created'
      ? 'Storage initialized. Empty local database is ready.'
      : 'Storage already exists. Existing database was preserved.');
  }
} catch (error) {
  const controlled = toStorageError(error);
  console.error(`${controlled.code}: ${controlled.message}`);
  process.exitCode = 1;
}
