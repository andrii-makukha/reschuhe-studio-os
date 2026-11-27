import nextEnvironment from '@next/env';
import { getDataSettings } from '../src/server/config/data-settings';
import { upgradeProcessing } from './upgrade-processing';

try {
  if (process.argv.length !== 2) throw Error('INVALID_ARGUMENTS');
  nextEnvironment.loadEnvConfig(process.cwd());
  console.info(JSON.stringify(await upgradeProcessing(getDataSettings(), 'development', 32)));
} catch {
  console.error('Invoice archive upgrade could not be verified. Inspect the backup before retrying.');
  process.exitCode=1;
}
