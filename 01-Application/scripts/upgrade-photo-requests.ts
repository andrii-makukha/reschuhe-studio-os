import nextEnvironment from '@next/env';
import { getDataSettings } from '../src/server/config/data-settings';
import { upgradeProcessing } from './upgrade-processing';

try {
  if (process.argv.length!==2) throw new Error('NO_ARGUMENTS');
  nextEnvironment.loadEnvConfig(process.cwd());
  console.info(JSON.stringify(await upgradeProcessing(getDataSettings(),'development',20)));
} catch {
  console.error('Photo request registry upgrade could not be verified. Inspect the source and its backup.');
  process.exitCode=1;
}
