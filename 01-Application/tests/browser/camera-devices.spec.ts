import { expect,test } from '@playwright/test';
import { fork } from 'node:child_process';
import path from 'node:path';
import { readFile,writeFile } from 'node:fs/promises';
import { X509Certificate } from 'node:crypto';
import { german as de } from '../../src/localization/dictionaries/german';
import { accessCommand,accessFixture,signIn } from '../support/access-browser';

test('two registered phone identities remain independently revocable from staff settings',async({page,browser},info)=>{
  const root=process.env.RS_DATA_ROOT;
  if(!root?.split(path.sep).includes('.test-work'))throw Error('Isolated test root required');
  const dir=path.join(root,'camera-test-identities');
  const child=fork('tests/support/camera-identity-server.ts',[],{execArgv:['--conditions=react-server','--import','tsx']});
  const childReady=new Promise<number>((resolve,reject)=>{
    child.once('message',value=>resolve(Number(value)));
    child.once('error',reject);
    child.once('exit',code=>reject(Error('Identity test server stopped: '+code)));
  });
  try {
    const port=await childReady,origin='https://local.playwright:'+port;
    await signIn(page,'management');
    await page.goto('/settings?tab=staff');
    await page.getByText(de.cameraDevices,{exact:true}).click();
    const emp=accessFixture('reception').id;
    const client=(name:string)=>browser.newContext({ignoreHTTPSErrors:true,clientCertificates:[
      {origin,certPath:path.join(dir,name+'.pem'),keyPath:path.join(dir,name+'.key')} ]});
    const first=await client('first'), second=await client('second');
    try {
      const phone1=await first.newPage(),phone2=await second.newPage();
      const status=async(p:typeof page)=> (await p.goto(origin+'/camera/status'))?.status();
      expect(await status(phone1)).toBe(403);
      for(const name of ['first','second']){
        await page.getByLabel(de.cameraEmployee,{exact:true}).selectOption(emp);
        await page.getByLabel(de.cameraDeviceName).fill(name);
        await page.getByLabel(de.cameraCertificate).setInputFiles(path.join(dir,name+'.pem'));
        await page.getByRole('button',{name:de.cameraBind,exact:true}).click();
        await expect(page.getByRole('listitem').filter({hasText:name}).getByRole('button',{name:de.cameraRevoke})).toBeVisible();
      }
      expect(await status(phone1)).toBe(200);
      expect(await status(phone2)).toBe(200);
      const row=page.getByRole('listitem').filter({hasText:'first'});
      await row.getByRole('button',{name:de.cameraRevoke}).click();
      await row.getByRole('button',{name:de.cameraConfirmRevoke}).click();
      await expect(row).toContainText(de.cameraRevoked);
      expect(await status(phone1)).toBe(403);
      expect(await status(phone2)).toBe(200);
      expect((await phone2.goto(origin+'/api/passport/gallery'))?.status()).toBe(404);
      const pem=await readFile(path.join(dir,'first.pem'),'utf8');
      expect((await accessCommand(page,'bind-camera',{employee:emp,label:'first',pem})).status()).toBe(409);
      const ordinary=await browser.newPage({baseURL:'http://127.0.0.1:4318'});
      try{
        await signIn(ordinary,'reception',{navigate:false});
        expect((await accessCommand(ordinary,'revoke-camera',{fingerprint:new X509Certificate(pem).fingerprint256})).status()).toBe(403);
      }finally{await ordinary.close();}
      const operators=(await (await page.request.get('/api/staff-access/operators')).json()).data.employees as import('../../src/staff-access/access-contract').AccessEmployee[];
      const employee=operators.find(e=>e.id===emp)!;
      const account={id:emp,displayName:employee.displayName,roles:employee.roles,locale:employee.locale};
      for(const [offset,active] of [false,true].entries()){
        expect((await accessCommand(page,'update-employee',{...account,active,expectedVersion:employee.version+offset,commandId:crypto.randomUUID()})).status()).toBe(200);
        expect(await status(phone2)).toBe(403);
      }
      await writeFile(info.outputPath('registry.json'),JSON.stringify({browser:info.project.name,bound:2,revoked:403,other:200,staffRoute:404,unbound:403,restoreRevoked:409}));
    }finally{await first.close();await second.close();}
  }finally{child.kill();}
});
