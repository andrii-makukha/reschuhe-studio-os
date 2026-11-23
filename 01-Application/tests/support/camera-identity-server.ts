import { readFileSync,writeFileSync,mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { getDataSettings } from '../../src/server/config/data-settings';
import { createCameraStatusServer } from '../../src/server/passport/camera-status-server';

const settings=getDataSettings();
if(!settings.dataRoot.split(path.sep).includes('.test-work'))throw Error('Isolated test root required');
process.umask(0o077);
const dir=path.join(settings.dataRoot,'camera-test-identities');
mkdirSync(dir,{mode:0o700});
const openssl=(...args:string[])=>execFileSync('/usr/bin/openssl',args,{cwd:dir,stdio:'ignore'});
openssl('req','-x509','-newkey','rsa:2048','-nodes','-days','1','-subj','/CN=Studio Test CA','-keyout','ca.key','-out','ca.pem');
for(const name of ['server','first','second']){
  openssl('req','-new','-newkey','rsa:2048','-nodes','-subj','/CN='+name,'-keyout',name+'.key','-out',name+'.csr');
  writeFileSync(path.join(dir,'extensions'),'basicConstraints=critical,CA:FALSE\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage='+
    (name==='server'?'serverAuth\nsubjectAltName=IP:127.0.0.1,DNS:local.playwright':'clientAuth'));
  openssl('x509','-req','-in',name+'.csr','-CA','ca.pem','-CAkey','ca.key','-CAcreateserial','-days','1','-extfile','extensions','-out',name+'.pem');
}
const read=(file:string)=>readFileSync(path.join(dir,file));
const server=createCameraStatusServer(settings,{key:read('server.key'),cert:read('server.pem'),ca:read('ca.pem')});
server.listen(0,'127.0.0.1',()=>{
  const address=server.address();
  if(typeof address!=='object'||!address)throw Error('Missing test address');
  process.send?.(address.port);
});
process.on('disconnect',()=>server.close(()=>process.exit(0)));
