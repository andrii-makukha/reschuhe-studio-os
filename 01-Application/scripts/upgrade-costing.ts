import nextEnvironment from '@next/env';
import {getDataSettings} from '../src/server/config/data-settings';
import {upgradeProcessing} from './upgrade-processing';

try {
  if(process.argv.length!==2)throw Error('NO_ARGUMENTS');
  nextEnvironment.loadEnvConfig(process.cwd());
  console.info(JSON.stringify(await upgradeProcessing(getDataSettings(),'development',29)));
} catch {
  console.error('Costing upgrade could not be verified. Inspect the database and its backup.');
  process.exitCode=1;
}
