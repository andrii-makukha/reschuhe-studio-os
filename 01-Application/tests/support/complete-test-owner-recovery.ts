// Exercise the post-approval step in a dedicated browser fixture. Never accepts studio data.
import fs from 'node:fs';
import path from 'node:path';
import { getDataSettings } from '../../src/server/config/data-settings';
import { readAccessEnvironment } from '../../src/server/config/data-environment';
import { ownerForRecovery,setLocalOwnerPassword } from '../../scripts/local-owner-account';
const root=process.env.RS_DATA_ROOT;
if(!root||!root.split(path.sep).includes('.test-work'))throw Error('Isolated fixture required');
const settings=getDataSettings();
if(readAccessEnvironment(settings).environment!=='test')throw Error('Test marker required');
const owner=ownerForRecovery(settings);
if(owner.login!=='test-owner')throw Error('Unexpected fixture');
await setLocalOwnerPassword(settings,owner,fs.readFileSync(0,'utf8'),Date.now()+30_000);
