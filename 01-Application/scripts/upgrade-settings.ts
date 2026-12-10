import nextEnvironment from '@next/env';
import { getDataSettings } from '../src/server/config/data-settings';
import { upgradeProcessing } from './upgrade-processing';

// Schema 39 -> 40 (S11 / F73): studio settings by level and personal preferences. Verified backup first; existing rows unchanged.
// Run on the studio's main database only with the owner (owner decision 10.12.2026).
try {
  if (process.argv.length !== 2) throw Error('NO_ARGUMENTS');
  nextEnvironment.loadEnvConfig(process.cwd());
  console.info(JSON.stringify(await upgradeProcessing(getDataSettings(), 'development', 39)));
} catch {
  console.error('Settings upgrade could not be verified. Inspect the backup before retrying.');
  process.exitCode = 1;
}
