import 'server-only';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { getDataSettings } from '../config/data-settings';
import { readAccessEnvironment } from '../config/data-environment';
import { AccessError } from '../staff-access/access-error';
const run=promisify(execFile);
let nextReveal=0;

// This gesture only selects a fixed file in Finder. Authentication and execution stay with the operator.
export async function revealRecoveryLauncher() {
  const settings=getDataSettings();
  if(process.platform!=='darwin'||settings.dataRoot!==getDataSettings(process.cwd(),{}).dataRoot||
      readAccessEnvironment(settings).environment!=='development')throw new AccessError('FORBIDDEN');
  if(Date.now()<nextReveal)throw new AccessError('RATE_LIMITED');
  nextReveal=Date.now()+30_000;
  await run('/usr/bin/open',['-R',path.resolve(/* turbopackIgnore: true */ process.cwd(),'..','ReSchuhe Recovery.terminal')],{timeout:5000});
}
