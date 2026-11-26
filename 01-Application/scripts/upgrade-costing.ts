import nextEnvironment from '@next/env';
import {getDataSettings} from '../src/server/config/data-settings';
import {upgradeProcessing} from './upgrade-processing';

try {
  const args=process.argv.slice(2);
  const overhead=args.length===1 && args[0]==='--overhead';
  if(args.length && !overhead) throw Error('INVALID_ARGUMENTS');
  nextEnvironment.loadEnvConfig(process.cwd());
  console.info(JSON.stringify(await upgradeProcessing(getDataSettings(),'development',overhead?30:29)));
} catch {
  console.error('Costing upgrade could not be verified. Inspect the database and its backup.');
  process.exitCode=1;
}
