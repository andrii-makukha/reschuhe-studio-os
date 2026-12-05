import nextEnvironment from '@next/env';
import { getDataSettings } from '../src/server/config/data-settings';
import { upgradeProcessing } from './upgrade-processing';

// Schema 38 -> 39: remembered sign-in on this Mac (Admin and Management). Verified backup first; existing rows unchanged.
try {
  if (process.argv.length !== 2) throw Error('NO_ARGUMENTS');
  nextEnvironment.loadEnvConfig(process.cwd());
  console.info(JSON.stringify(await upgradeProcessing(getDataSettings(), 'development', 38)));
} catch {
  console.error('Remembered sign-in upgrade could not be verified. Inspect the backup before retrying.');
  process.exitCode = 1;
}
