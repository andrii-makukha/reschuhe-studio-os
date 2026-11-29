import nextEnvironment from '@next/env';
import {getDataSettings} from '../src/server/config/data-settings';
import {upgradeProcessing} from './upgrade-processing';

try {
  const option=process.argv[2];
  if(process.argv.length>3||(option!==undefined&&option!=='--pickup'&&option!=='--channels'))throw Error('INVALID_ARGUMENTS');
  nextEnvironment.loadEnvConfig(process.cwd());
  console.info(JSON.stringify(await upgradeProcessing(getDataSettings(), 'development', option==='--channels'?36:option==='--pickup'?35:34)));
} catch {
  console.error('Document mail upgrade could not be verified. Inspect the backup before retrying.');
  process.exitCode = 1;
}
