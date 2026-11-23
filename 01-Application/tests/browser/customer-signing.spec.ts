import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';
import type {Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {accessOrigin,signIn,sessionState} from '../support/access-browser';
import {data,post} from '../support/pricing-browser';
import {openRestoredAtelier,takeAtelierBackup} from '../support/restored-atelier';
import {german as de} from '../../src/localization/dictionaries/german';
import {signingText,type Saved,type Summary} from '../../src/signing/document';

// Capture the exact file given to the operating system, without selecting a real recipient.
async function captureShare(page: Page) {
  await page.evaluate(() => {
    Object.defineProperty(navigator, 'canShare', {configurable:true, value:({files}:ShareData) => files?.length===1 && files[0]?.type==='text/plain'});
    Object.defineProperty(navigator, 'share', {configurable:true, value:async ({files}:ShareData) => {
      if (!files?.[0]) throw Error('Missing file');
      document.documentElement.dataset.sharedFile = await files[0].text();
    }});
  });
}
test('offline tablet signs only its issued version and the desk archives a reproducible customer copy',async({browser,page},info)=>{
 test.setTimeout(110000);
 await signIn(page,'reception',{navigate:false});
 const create=(displayName:string)=>post(page,'customer-workspace','create-private',{commandId:randomUUID(),displayName}).then(r=>data<{accountId:string}>(r,201));
 const a=await create('TEST Kunde <A>'),b=await create('TEST Kunde B');
 const panel=page.getByTestId('signing');
 async function open(id:string){
   await page.goto('/customers/'+id);await panel.getByRole('button',{name:de.signManage}).click();
 }
 await open(a.accountId);
 await panel.getByLabel(de.signLang).selectOption('ru');
 await panel.getByRole('button',{name:de.signIssue}).click();
 await captureShare(page);
 await panel.getByRole('button',{name:de.signShare,exact:true}).click();
 await expect(panel.getByRole('status')).toContainText(de.signAwaitReturn);
 const address=await page.locator('html').getAttribute('data-shared-file');
 expect(address).toMatch(/^data:text\/html;charset=utf-8;base64,/);
 let transfer=page.waitForEvent('download');
 await panel.getByRole('button',{name:de.signDownload}).click();
 const htmlFile=info.outputPath('tablet.html');await (await transfer).saveAs(htmlFile);
 const tablet=await browser.newContext({viewport:{width:820,height:1180},hasTouch:true,isMobile:true,offline:true});
 const guest=await tablet.newPage(),ru=signingText.ru;
 const internet:string[]=[];guest.on('request',r=>{if(/^https?:/.test(r.url()))internet.push(r.url());});
 try{
   const html=await readFile(htmlFile);
   await guest.goto('data:text/html;charset=utf-8;base64,'+html.toString('base64'));
   await expect(guest.getByRole('heading',{name:ru.terms,exact:true})).toBeVisible();
   await expect(guest.getByText(ru.privacyBody,{exact:true})).toBeVisible();
   // The downloaded file also runs without a studio session or a network connection.
   expect(address).toBe('data:text/html;charset=utf-8;base64,'+html.toString('base64'));
   await guest.goto(address!);
   await expect(guest.getByRole('heading',{name:ru.title})).toBeVisible();
   await expect(guest.getByText('TEST Kunde B')).toHaveCount(0);
   expect(await guest.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
   for(const label of [ru.accept,ru.evidence,ru.marketing])await expect(guest.getByLabel(label)).not.toBeChecked();
   await guest.getByLabel(ru.marketing).check();await guest.getByLabel(ru.marketing).uncheck();
   await guest.getByLabel(ru.evidence).check();
   await guest.getByLabel(ru.accept).check();await guest.getByLabel(ru.name).fill('TEST Anna');
   await guest.getByRole('button',{name:ru.submit}).click();await expect(guest.getByRole('alert')).toHaveText(ru.error);
   const pad=guest.locator('#pad');await pad.scrollIntoViewIfNeeded();const rect=(await pad.boundingBox())!;
   await guest.mouse.move(rect.x+25,rect.y+39);await guest.mouse.down();await guest.mouse.move(rect.x+75,rect.y+17,{steps:7});await guest.mouse.move(rect.x+134,rect.y+80,{steps:9});await guest.mouse.up();
   await guest.getByRole('button',{name:ru.submit}).click();
   await captureShare(guest);
   await guest.locator('#send').click();
   await expect.poll(()=>guest.locator('html').getAttribute('data-shared-file')).toBeTruthy();
   const shared=await guest.locator('html').getAttribute('data-shared-file');
   const out=guest.waitForEvent('download');await guest.getByRole('button',{name:ru.save}).click();
   const returned=info.outputPath('return.json');await (await out).saveAs(returned);
   const payload=JSON.parse(await readFile(returned,'utf8'));
   expect(JSON.parse(shared!)).toEqual(payload);
   expect(payload).not.toHaveProperty('token');expect(payload.mac).toMatch(/^[a-f0-9]{64}$/);
   expect(payload.signature).toMatchObject({evidence:true,marketing:false,accepted:true});expect(payload.signature.strokes[0].length).toBeGreaterThan(2);
   expect(internet).toEqual([]);
   await open(b.accountId);await panel.getByLabel(de.signImport).setInputFiles(returned);
   await expect(panel.getByRole('alert')).toHaveText(de.signMismatch);await expect(panel.getByTestId('signed-copy')).toHaveCount(0);
   await open(a.accountId);
   const modified={...payload,snapshot:{...payload.snapshot,text:{...payload.snapshot.text,termsBody:'OTHER VERSION'}}};
   await panel.getByLabel(de.signImport).setInputFiles({name:'modified.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(modified))});
   await expect(panel.getByRole('alert')).toHaveText(de.signMismatch);
   const changedConsent={...payload,signature:{...payload.signature,marketing:true}};
   await panel.getByLabel(de.signImport).setInputFiles({name:'changed-choice.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(changedConsent))});
   await expect(panel.getByRole('alert')).toHaveText(de.signMismatch);
   await panel.getByLabel(de.signImport).setInputFiles({name:'signed.txt',mimeType:'text/plain',buffer:Buffer.from(shared!)});await expect(panel.getByRole('status')).toContainText(de.signStored);
   await panel.getByLabel(de.signImport).setInputFiles(returned);await expect(panel.locator('ul li')).toHaveCount(1);
   await page.reload();await panel.getByRole('button',{name:de.signManage}).click();await panel.locator('li button').click();
   const frame=panel.frameLocator('iframe');await expect(frame.getByText(ru.termsBody)).toBeVisible();
   await expect(frame.locator('svg polyline')).toHaveCount(1);await expect(frame.getByText(ru.marketing,{exact:false})).toContainText(ru.no);
   transfer=page.waitForEvent('download');await panel.getByRole('button',{name:de.signExport}).click();
   const copyPath=info.outputPath('customer-copy.html');await (await transfer).saveAs(copyPath);
   const copy=await readFile(copyPath,'utf8');expect(copy).not.toContain(payload.mac);expect(copy).not.toContain('<script');
   await guest.goto(pathToFileURL(copyPath).href);await expect(guest.getByText(ru.termsBody)).toBeVisible();
   const beforeWithdrawal=takeAtelierBackup();
   await panel.getByRole('button',{name:de.signWithdraw}).click();await expect(panel.getByText(de.signWithdrawn,{exact:false})).toBeVisible();
   await expect(openRestoredAtelier(browser,beforeWithdrawal)).rejects.toThrow(/PRIVACY_LEDGER_MISMATCH/);
   const archive=await openRestoredAtelier(browser,takeAtelierBackup());
   try{
     const viewer=await archive.page();await archive.login(viewer,'reception');
     const headers={Origin:archive.origin,'X-CSRF-Token':(await archive.session(viewer)).session!.csrfToken};
     const read=(body:object)=>viewer.request.post(archive.origin+'/api/customer-signing',{headers,data:body});
     const saved=await data<Saved>(await read({accountId:a.accountId,action:'get',id:payload.id}));
     expect(saved.snapshot).toEqual(payload.snapshot);expect(saved.signature).toEqual(payload.signature);expect(saved.withdrawn).toEqual(['evidence']);
     expect(await data<Summary[]>(await read({accountId:b.accountId,action:'list'}))).toEqual([]);
   }finally{await archive.close();}
   const master=await browser.newPage({baseURL:accessOrigin});
   try{
     await signIn(master,'processing',{navigate:false});
     expect((await master.request.post('/api/customer-signing',{headers:{Origin:accessOrigin,'X-CSRF-Token':(await sessionState(master.request)).session!.csrfToken},
       data:{action:'get',accountId:a.accountId,id:payload.id}})).status()).toBe(403);
   }finally{await master.close();}
 }finally{await tablet.close();}
});

test('a club representative signs the German offline address with both optional choices cleared',async({browser,page},info)=>{
 await signIn(page,'reception',{navigate:false});
 const club=await data<{accountId:string}>(await post(page,'customer-workspace','create-organization',{commandId:randomUUID(),displayName:'TEST Schuhclub'}),201);
 await page.goto('/organizations/'+club.accountId);const panel=page.getByTestId('signing');
 await panel.getByRole('button',{name:de.signManage}).click();
 await panel.getByRole('button',{name:de.signIssue}).click();
 await page.evaluate(()=>{
   Object.defineProperty(navigator,'canShare',{configurable:true,value:()=>true});
   Object.defineProperty(navigator,'share',{configurable:true,value:async()=>{throw new DOMException('Cancelled','AbortError');}});
 });
 await panel.getByRole('button',{name:de.signShare,exact:true}).click();
 await expect(panel.getByRole('status')).toHaveText(de.signCancelled);
 await page.evaluate(()=>Object.defineProperty(navigator,'canShare',{configurable:true,value:()=>false}) && true);
 const fallback=page.waitForEvent('download');
 await panel.getByRole('button',{name:de.signShare,exact:true}).click();
 const fallbackPath=info.outputPath('airdrop.txt');await (await fallback).saveAs(fallbackPath);
 await expect(panel.getByRole('status')).toHaveText(de.signFinder);
 const download=page.waitForEvent('download');
 await panel.getByRole('button',{name:de.signDownload}).click();
 const html=info.outputPath('club-tablet.html');await (await download).saveAs(html);
 const tablet=await browser.newContext({offline:true,hasTouch:true,viewport:{width:768,height:1024},isMobile:true});
 try{
  const client=await tablet.newPage(),t=signingText.de;
  expect(await readFile(fallbackPath,'utf8')).toBe('data:text/html;charset=utf-8;base64,'+(await readFile(html)).toString('base64'));
  await client.goto(await readFile(fallbackPath,'utf8'));
  await client.getByLabel(t.accept).check();await client.getByLabel(t.name).fill('TEST Clubvertreter');
  await expect(client.getByLabel(t.evidence)).not.toBeChecked();await expect(client.getByLabel(t.marketing)).not.toBeChecked();
  const pad=client.locator('#pad');await pad.scrollIntoViewIfNeeded();const rect=(await pad.boundingBox())!;
  await client.mouse.move(rect.x+15,rect.y+12);await client.mouse.down();await client.mouse.move(rect.x+100,rect.y+50,{steps:5});await client.mouse.up();
  await client.getByRole('button',{name:t.submit}).click();
  await client.evaluate(()=>Object.defineProperty(navigator,'canShare',{configurable:true,value:()=>false}) && true);await client.locator('#send').click();await expect(client.locator('#save')).toBeFocused();
  const response=client.waitForEvent('download');await client.getByRole('button',{name:t.save}).click();
  const returned=info.outputPath('club-return.json');await (await response).saveAs(returned);
  await panel.getByLabel(de.signImport).setInputFiles(returned);
  await expect(panel.getByRole('status')).toHaveText(de.signStored);
  for(const label of [t.evidence,t.marketing])await expect(panel.frameLocator('iframe').getByText(label,{exact:false})).toContainText(t.no);
 }finally{await tablet.close();}
});
