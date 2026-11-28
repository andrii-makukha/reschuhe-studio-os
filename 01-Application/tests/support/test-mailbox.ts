import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {createInterface} from 'node:readline';
import {join} from 'node:path';
import {writeFileSync} from 'node:fs';

export async function startTestMailbox(root:string) {
  const cert=join(root,'test-mail.crt'), key=join(root,'test-mail.key'),cfg=join(root,'tls.cnf');
  writeFileSync(cfg,'[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=127.0.0.1\n[ext]\nsubjectAltName=IP:127.0.0.1\nbasicConstraints=critical,CA:TRUE\nextendedKeyUsage=serverAuth\n',{mode:0o600});
  execFileSync('/usr/bin/openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','2','-config',cfg,'-keyout',key,'-out',cert],{stdio:'ignore'});
  const child=spawn('/usr/bin/python3',['tests/support/studio-test-smtp.py',root],{stdio:['ignore','pipe','inherit']});
  const lines=createInterface({input:child.stdout});
  try{
    const [line]=await Promise.race([once(lines,'line'),once(child,'exit').then(()=>{throw Error('Test inbox exited before binding');})]);
    const {port}=JSON.parse(line);
    return {env:{RS_TEST_MAIL_PORT:String(port),NODE_EXTRA_CA_CERTS:cert},stop:()=>child.kill()};
  }catch(error){child.kill();throw error;}finally{lines.close();}
}
