import nextEnvironment from '@next/env';
import {getDataSettings} from '../src/server/config/data-settings';
import {upgradeProcessing} from './upgrade-processing';

try {
  const pickup = process.argv[2] === '--pickup';
  if (process.argv.length !== (pickup ? 3 : 2)) throw Error('INVALID_ARGUMENTS');
  nextEnvironment.loadEnvConfig(process.cwd());
  console.info(JSON.stringify(await upgradeProcessing(getDataSettings(), 'development', pickup ? 35 : 34)));
} catch {
  console.error('Document mail upgrade could not be verified. Inspect the backup before retrying.');
  process.exitCode = 1;
}
