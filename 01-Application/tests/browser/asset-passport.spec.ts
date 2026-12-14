import { checkPhotoReview } from '../support/photo-request-browser';
import type { PhotoRequestRecord } from '../../src/passport/privacy-contract';
import { randomUUID,createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { copyFile,readFile,writeFile } from 'node:fs/promises';
import { test,expect,type Locator,type Page } from '@playwright/test';
import sharp from 'sharp';
import { accessCommand,accessOrigin,signIn,sessionState } from '../support/access-browser';
import { data,post,registered,service,tax,price,agree } from '../support/pricing-browser';
import { act,readBoard,readQueue,markReady } from '../support/pickup-browser';
import { openRestoredAtelier,takeAtelierBackup } from '../support/restored-atelier';
import { verifyPortableVisits } from '../support/verify-portable-visits';
import type { VisitGallery } from '../../src/passport/photo-contract';
import type { PickupReceipt } from '../../src/pickup/pickup-contract';
import type { AssetVisit,OrderPage } from '../../src/order-workspace/order-contract';
import { german as de,type Dictionary } from '../../src/localization/dictionaries/german';
import { russian as ru } from '../../src/localization/dictionaries/russian';

const hash=(b:Buffer)=>createHash('sha256').update(b).digest('hex');
async function image(color:string,orientation=1) {
  return sharp({create:{width:96,height:64,channels:3,background:color}}).withMetadata({orientation}).png().toBuffer();
}
const gallery=(page:Page,visitId:string,history=false)=>post(page,'passport','gallery',{visitId,history}).then(r=>data<VisitGallery>(r));
const directCapture=process.env.RS_S03_CAPTURE_SIMULATION==='1';
async function add(panel:Locator,m:Dictionary,stage:'before'|'after',bytes:Buffer,caption:string,format:'jpeg'|'heic',phone:1|2,assetNumber:string,orderNumber:string) {
  let captured:Buffer|undefined;
  await panel.getByRole('button',{name:m.ppAdd,exact:true}).click();
  const form=panel.locator('form');
  await form.getByRole('radio',{name:stage==='before'?m.ppBefore:m.ppAfter,exact:true}).check();
  const picker=form.getByLabel(m.ppChoose,{exact:true});
  await expect(picker).toHaveAttribute('accept',/image\/\*/);
  await expect(picker).toHaveAttribute('accept',/image\/heic/);
  await expect(form.getByRole('button',{name:m.ppDeviceImport})).toBeVisible();
  await form.getByLabel(m.ppCaption,{exact:true}).fill(caption);
  if(directCapture){
    const root=process.env.RS_DATA_ROOT;
    if(!root?.split(path.sep).includes('.test-work'))throw Error('Camera simulation requires an isolated dataset');
    const phase=stage==='before'?m.ppBefore:m.ppAfter;
    const context=[assetNumber,orderNumber,phase].join(' · ');
    const card=m===ru?`ReSchuhe Studio\n\nПара: ${assetNumber}\nЗаказ: ${orderNumber}\nЭтап: ${phase}`:`ReSchuhe Studio\n\nPaar: ${assetNumber}\nAuftrag: ${orderNumber}\nPhase: ${phase}`;
    const plan=(action:string)=>writeFile(path.join(root,'capture-plan.json'),JSON.stringify({phone,stage,context,card,action}));
    const shutter=form.getByRole('button',{name:m.ppCapture,exact:true});
    if(phone===1&&stage==='before'){
      await plan('disconnect');await shutter.click();
      await expect(form.getByRole('alert')).toHaveText(m.ppCaptureUnavailable);
      await plan('cancel');await shutter.click();
      await expect(shutter).toBeEnabled();await expect(panel.locator('figure')).toHaveCount(0);
    }
    await plan('shutter');
    const sent=panel.page().waitForRequest(r=>new URL(r.url()).pathname==='/api/passport/capture');
    await shutter.click();
    const request=await sent;
    await expect(form).toHaveCount(0);
    // A lost acknowledgement can be retried even after the phone has disconnected.
    await plan('disconnect');
    const retry=await data<{duplicate:boolean}>(await post(panel.page(),'passport','capture',request.postDataJSON()));
    expect(retry.duplicate).toBe(true);
    captured=await readFile(path.join(root,'camera-'+phone+'-'+stage+'.jpg'));
    const colors=[[42,111,81],[205,144,53],[37,94,164],[163,58,102]];
    const expected=colors[(phone-1)*2+Number(stage==='after')]!;
    const pixel=await sharp(captured).resize(1,1).removeAlpha().raw().toBuffer();
    expected.forEach((channel,i)=>expect(Math.abs(pixel[i]!-channel)).toBeLessThan(5));
  }else if(format==='heic'&&process.env.RS_S03_USB_SIMULATION==='1'){
    const root=process.env.RS_DATA_ROOT;
    if(!root||!root.split(path.sep).includes('.test-work'))throw Error('USB simulation requires an isolated test dataset');
    const select=async(disconnect:boolean)=>{
      await writeFile(path.join(root,'usb-test-selection.json'),JSON.stringify({source:phone,stage,disconnect}));
      await form.getByRole('button',{name:m.ppDeviceImport}).click();
    };
    if(phone===1&&stage==='before'){
      await select(true);
      await expect(form.getByRole('alert')).toHaveText(m.ppDeviceUnavailable);
      await expect(panel.locator('figure')).toHaveCount(0);
    }
    await select(false);
  }else{
    await picker.setInputFiles({name:'IMG_0001.'+(format==='heic'?'HEIC':'jpg'),mimeType:format==='heic'&&stage==='after'?'':('image/'+format),buffer:bytes});
    await form.getByRole('button',{name:m.ppSave,exact:true}).click();
  }
  await expect(form).toHaveCount(0);await expect(panel.getByRole('img',{name:caption,exact:true})).toBeVisible();
  return captured;
}
for (const format of ['jpeg','heic'] as const) {
test(`a single AS keeps ${format} originals and before/after images in their own visits through handover, access changes and restore`,async({page,browser},info)=>{
  test.setTimeout(125000);
  const worker=await browser.newPage({baseURL:accessOrigin}),admin=await browser.newPage({baseURL:accessOrigin}),desk=await browser.newPage({baseURL:accessOrigin});
  try {
    await signIn(page,'management',{navigate:false});await signIn(worker,'processing',{navigate:false});await signIn(admin,'admin',{navigate:false});await signIn(desk,'reception',{navigate:false});
    const {intake}=await registered(page,'B2C',[{description:'TEST Leder-Sneaker',material:'Glattleder',category:'Sneaker',conditionNote:'TEST Kratzer an der Ferse'}]);
    const asset=intake.items[0]!,reference={id:asset.assetId!,accountId:intake.customer.id,kind:'B2C'};
    const visits=()=>post(page,'order-workspace','asset-history',{...reference,limit:20,offset:0}).then(r=>data<OrderPage<AssetVisit>>(r));
    const a=(await visits()).items[0]!;
    const stems=['first-before','first-after','second-before','second-after'];
    const extension=format==='jpeg'?'jpg':'heic';
    const originals:Buffer[]=await Promise.all(stems.map(n=>readFile('tests/fixtures/passport/'+n+'.'+extension)));
    const references:Buffer[]=await Promise.all(stems.map(n=>readFile('tests/fixtures/passport/'+n+'.jpg')));
    const downloads:{visit:string;stage:string;sha256:string;extension:string}[]=[];
    await desk.goto('/orders/'+intake.id);await desk.getByTestId('order-composition').getByTestId('asset-number').click();
    await expect(desk.getByTestId('asset-record')).toContainText(asset.assetNumber!);
    const url=desk.url(),aPanel=desk.locator('[data-visit="'+a.visitId+'"]');
    await expect(aPanel.locator('.pp-condition')).toContainText('TEST Kratzer');
    await aPanel.getByRole('button',{name:de.ppOpen}).click();
    async function addVisitPhoto(panel:Locator,m:Dictionary,index:number,caption:string,visit:AssetVisit,phone:1|2){
      const captured=await add(panel,m,index%2?'after':'before',originals[index]!,caption,format,phone,asset.assetNumber!,visit.orderNumber);
      if(captured){
        originals[index]=captured;references[index]=captured;
        const stage=index%2?'after':'before';
        await copyFile(path.join(process.env.RS_DATA_ROOT!,`card-${phone}-${stage}.png`),info.outputPath(stems[index]+'-card.png'));
      }
    }
    await addVisitPhoto(aPanel,de,0,'V1 · vor der Pflege',a,1);
    await addVisitPhoto(aPanel,de,1,'V1 · nach der Pflege',a,1);
    const photosA=(await gallery(desk,a.visitId)).photos;
    expect(photosA).toHaveLength(2);
    const old=photosA.find(p=>p.stage==='before')!;
    expect(old).toMatchObject({width:560,height:560,author:'TEST reception'});
    const raw=(viewer:Page,visitId:string,photoId:string,variant:string,origin=accessOrigin)=>post(viewer,'passport','photo',{visitId,photoId,variant},origin);
    const firstPreview=await raw(desk,a.visitId,old.id,'display');
    expect(firstPreview.status()).toBe(200);expect(firstPreview.headers()['cache-control']).toContain('no-store');
    const md=await sharp(await firstPreview.body()).metadata();expect(md.exif).toBeUndefined();expect(md.orientation).toBeUndefined();
    expect((await raw(admin,a.visitId,old.id,'thumb')).status()).toBe(403);
    const withoutDevice={visitId:a.visitId,commandId:randomUUID(),stage:'before',angle:'overall',locale:'de'};
    expect((await post(admin,'passport','device',withoutDevice)).status()).toBe(403);
    expect((await post(admin,'passport','capture',withoutDevice)).status()).toBe(403);
    expect((await raw(worker,a.visitId,old.id,'thumb')).status()).toBe(403);
    const catalog=await service(page),t=await tax(page),p=await price(page,catalog.receipt.entityId,t.receipt.entityId);
    await agree(page,intake,catalog.receipt.entityId,p.entityId);
    const lot=(await readQueue(page,intake.number!)).lots[0]!;
    await markReady(page,worker,intake.number!,lot);
    await worker.goto('/processing');const queueItem=worker.locator('[data-lot-id="'+lot.id+'"]');
    await queueItem.getByRole('button',{name:de.ppPhotos,exact:true}).click();
    await expect(queueItem.getByRole('img',{name:'V1 · vor der Pflege'})).toBeVisible();
    await queueItem.getByRole('button',{name:de.ppAdd,exact:true}).click();
    const workerForm=queueItem.locator('form');
    await workerForm.getByRole('radio',{name:de.ppAfter,exact:true}).check();
    await workerForm.getByLabel(de.ppCaption,{exact:true}).fill('V1 · nach der Pflege');
    await workerForm.getByLabel(de.ppChoose,{exact:true}).setInputFiles({name:'IMG_0001.'+extension,mimeType:'image/'+format,buffer:originals[1]!});
    await workerForm.getByRole('button',{name:de.ppSave,exact:true}).click();
    await expect(queueItem.getByText(de.ppDuplicate,{exact:true})).toBeVisible();
    expect((await raw(worker,a.visitId,old.id,'original')).status()).toBe(403);
    const latest=(await readBoard(page,intake.id)).lots[0]!;
    const h=await data<PickupReceipt>(await act(page,{action:'pickup-issue',commandId:randomUUID(),orderId:intake.id,tag:lot.tag,
      expectedVersion:latest.placementVersion,qualityVersion:latest.qualityVersion,verified:true,recipient:'TEST handover'}));
    expect((await raw(worker,a.visitId,old.id,'thumb')).status()).toBe(403);
    const next=await data<PickupReceipt>(await act(desk,{action:'aftercare-visit',orderId:intake.id,tag:lot.tag,latestTag:lot.tag,commandId:randomUUID(),
      verified:true,shelf:'P-0001',defectZone:'toe',defectSide:'right',condition:'TEST Neuer Abrieb an der Spitze'}));
    const [b,prior]=(await visits()).items;
    expect(prior?.visitId).toBe(a.visitId);expect(b!.orderNumber).toBe(next.visit!.number);expect(b!.orderId).not.toBe(a.orderId);
    expect(b!.item.assetId).toBe(asset.assetId);expect(b!.tag).not.toBe(lot.tag);
    await desk.goto('/orders/'+b!.orderId);await desk.getByTestId('order-composition').getByTestId('asset-number').click();
    await desk.getByRole('button',{name:de.russianLanguage,exact:true}).click();
    const bPanel=desk.locator('[data-visit="'+b!.visitId+'"]');
    await expect(bPanel.locator('.pp-condition')).toContainText('TEST Neuer Abrieb');
    await bPanel.getByRole('button',{name:ru.ppOpen}).click();await expect(bPanel).toContainText(ru.ppEmpty);
    await addVisitPhoto(bPanel,ru,2,'V2 · до работ',b!,2);
    await addVisitPhoto(bPanel,ru,3,'V2 · после работ',b!,2);
    await aPanel.getByRole('button',{name:ru.ppOpen}).click();await expect(aPanel.getByRole('img',{name:'V1 · vor der Pflege'})).toBeVisible();
    await expect(aPanel.locator('figure')).toHaveCount(2);await expect(bPanel.locator('figure')).toHaveCount(2);
    await expect(bPanel.locator('[title*="V1 · vor der Pflege"]')).toHaveCount(0);await expect(bPanel.locator('[title*="V2 · до работ"]')).toHaveCount(1);
    await expect(aPanel.locator('[title*="V2 · до работ"]')).toHaveCount(0);await expect(aPanel.locator('[title*="V1 · vor der Pflege"]')).toHaveCount(1);
    const photosB=(await gallery(page,b!.visitId)).photos;expect(photosB).toHaveLength(2);
    const wrongVisit=await raw(desk,b!.visitId,old.id,'display');expect(wrongVisit.status()).toBe(409);
    expect(wrongVisit.headers()['content-type']).toContain('application/json');
    await bPanel.getByRole('button',{name:ru.privacyTitle}).click();
    await expect(bPanel.getByTestId('photo-review-date')).toHaveText(ru.retentionAwait);
    await aPanel.getByRole('button',{name:ru.privacyTitle}).click();
    const handover=(await readBoard(page,intake.id)).lots.find(row=>row.tag===lot.tag)!.issued!;
    const localDay=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'}).format(handover.at);
    const expectedDay=new Date(Date.parse(localDay+'T00:00:00Z')+90*86400000).toISOString().slice(0,10);
    await expect(aPanel.getByTestId('photo-review-date').locator('time')).toHaveAttribute('datetime',expectedDay);
    await aPanel.getByRole('button',{name:ru.privacyTitle}).click();
    if(format==='jpeg')await checkPhotoReview(browser,page,desk,worker,admin,aPanel,a.visitId,b!.visitId,intake.id,lot.tag,photosA.map(p=>p.id));
    // Decode the visible image and download the original from every card, even when every upload had the same camera filename.
    for (const [panel,rows,visit,other,base] of [[aPanel,photosA,a,b!,0],[bPanel,photosB,b!,a,2]] as const) {
      for (const photo of rows) {
        const index=base+(photo.stage==='after'?1:0);
        const figure=panel.locator('[data-phase="'+photo.stage+'"] [data-photo="'+photo.id+'"]');
        await expect(figure.locator('img')).toHaveJSProperty('naturalWidth',480);
        await figure.getByRole('button',{name:ru.ppEnlarge}).click();
        const dlg=desk.getByRole('dialog'),img=dlg.getByRole('img',{name:photo.caption,exact:true});
        await expect(img).toHaveJSProperty('naturalWidth',560);
        await img.evaluate(node=>(node as HTMLImageElement).decode());
        const visible=await img.screenshot({animations:'disabled'});
        const response=await raw(desk,visit.visitId,photo.id,'display'),display=await response.body();
        expect(response.headers()['content-type']).toBe('image/jpeg');
        const screenshot=await sharp(visible).metadata(),side=Math.min(screenshot.width!,screenshot.height!);
        const painted=await sharp(visible).extract({left:Math.floor((screenshot.width!-side)/2),top:Math.floor((screenshot.height!-side)/2),width:side,height:side}).png().toBuffer();
        const scene=(buf:Buffer)=>sharp(buf).resize(32,32,{fit:'fill'}).extract({left:2,top:2,width:28,height:28}).removeAlpha().raw().toBuffer();
        const [seen,served,expected]=await Promise.all([scene(painted),scene(display),scene(references[index]!)]);
        const difference=(left:Buffer,right:Buffer)=>left.reduce((sum,n,k)=>sum+Math.abs(n-right[k]!),0)/left.length;
        // Compare what the browser actually painted to the private response and to the independent source scene.
        expect(difference(seen,served),format+' painted '+stems[index]).toBeLessThan(6);
        expect(difference(served,expected),format+' source '+stems[index]).toBeLessThan(6);
        const downloadEvent=desk.waitForEvent('download');
        await dlg.getByRole('button',{name:ru.ppOriginal}).click();
        const download=await downloadEvent;
        expect(download.suggestedFilename()).toBe('ReSchuhe-'+photo.id+'.'+extension);
        const file=info.outputPath(stems[index]+'.'+extension);
        await download.saveAs(file);
        const sha256=hash(await readFile(file));
        expect(sha256).toBe(hash(originals[index]!));
        downloads.push({visit:visit.orderNumber,stage:photo.stage,sha256,extension});
        const cross=await raw(desk,other.visitId,photo.id,'original');
        expect(cross.status()).toBe(409);expect(cross.headers()['content-type']).toContain('application/json');
        await dlg.getByRole('button',{name:ru.close}).click();
      }
    }
    await bPanel.screenshot({path:info.outputPath('visit-two-ru.png'),animations:'disabled'});
    await desk.setViewportSize({width:390,height:844});await desk.emulateMedia({reducedMotion:'reduce'});
    expect(await desk.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    if (process.env.RS_F40_VERIFY==='1' && format==='heic') {
      await verifyPortableVisits(browser,desk,[{visit:prior!,photos:photosA},{visit:b!,photos:photosB}],info);
    } else {
      const restored=await openRestoredAtelier(browser,takeAtelierBackup());
      try {
        const viewer=await restored.page();await restored.login(viewer,'reception');await viewer.goto(restored.origin+new URL(url).pathname+new URL(url).search);
        await expect(viewer.getByTestId('asset-record')).toContainText(asset.assetNumber!);
        if(format==='jpeg'){
          const read=(visitId:string)=>restored.read<PhotoRequestRecord[]>(viewer,'passport','privacy',{action:'list',visitId});
          const records=await read(a.visitId);expect(records).toHaveLength(1);
          expect(records[0]!.decisions.map(d=>d.action)).toEqual(['defer','approve']);
          expect(records[0]!.photos.map(p=>p.id).sort()).toEqual(photosA.map(p=>p.id).sort());
          expect(await read(b!.visitId)).toEqual([]);
        }
        for(const [rows,v,base] of [[photosA,a,0],[photosB,b!,2]] as const){
          for(const photo of rows){
            const original=await raw(viewer,v.visitId,photo.id,'original',restored.origin);
            expect(original.status()).toBe(200);expect(original.headers()['content-type']).toBe('image/'+format);expect(hash(await original.body())).toBe(hash(originals[base+(photo.stage==='after'?1:0)]!));
            for(const variant of ['thumb','display']) {
              const restoredImage=await raw(viewer,v.visitId,photo.id,variant,restored.origin);
              expect(restoredImage.status()).toBe(200);
              expect((await sharp(await restoredImage.body()).metadata()).format).toBe('jpeg');
            }
          }
        }
      }finally{await restored.close();}
    }
    const guest=await browser.newPage({baseURL:accessOrigin});
    try {
      await guest.goto(url);await expect(guest.getByTestId('app-shell')).toHaveCount(0);await expect(guest.locator('input[type=password]')).toBeVisible();
      expect((await guest.request.post('/api/passport/photo',{headers:{Origin:accessOrigin},data:{visitId:a.visitId,photoId:old.id,variant:'thumb'}})).status()).toBe(401);
    }finally{await guest.close();}
    await writeFile(info.outputPath('two-visits.json'),JSON.stringify({engine:info.project.name,version:browser.version(),AS:asset.assetNumber,
      visits:[{RS:a.orderNumber,tag:a.tag,handover:h.code,condition:a.item.conditionNote,phases:photosA.map(i=>i.stage).sort()},
        {RS:b!.orderNumber,tag:b!.tag,condition:b!.item.conditionNote,phases:photosB.map(i=>i.stage).sort()}],
      format,downloads,originalsCheckedAfterRestore:4,displayAndThumbsCheckedAfterRestore:8,mismatchedVisitStatus:409,workerBeforeAssignment:403,
      assignedWorkerCanView:true,workerOriginal:403,workerAfterHandover:403,technicalAdmin:403,anonymous:401,metadataStripped:true,syntheticImages:true,inputSource:directCapture?'direct-capture-two-simulated-iphones':format==='heic'&&process.env.RS_S03_USB_SIMULATION==='1'?'native-picker-simulated-two-iphones':'file',mobileWidth:390},null,2));
  }finally{await worker.close();await admin.close();await desk.close();}
});
}
test('an invalid photo stays outside the record, concurrent duplicate commands produce one entry and replacement retains the original version',async({page},info)=>{
  await signIn(page,'reception',{navigate:false});const {intake}=await registered(page,'B2C',[{}]);const item=intake.items[0]!;
  const q=await data<OrderPage<AssetVisit>>(await post(page,'order-workspace','asset-history',{id:item.assetId,accountId:intake.customer.id,kind:'B2C'}));
  const visitId=q.items[0]!.visitId,csrf=(await sessionState(page.request)).session!.csrfToken;
  const upload=(bytes:Buffer,cmd:string,extra:Record<string,string>={})=>page.request.post('/api/passport/upload',{headers:{Origin:accessOrigin,'Content-Type':'application/octet-stream',
    'X-CSRF-Token':csrf,'X-Visit-Id':visitId,'X-Command-Id':cmd,'X-Photo-Details':encodeURIComponent(JSON.stringify({stage:'before',angle:'sole',...extra}))},data:bytes});
  const denied=await page.request.post('/api/passport/upload',{headers:{Origin:accessOrigin,'Content-Type':'image/jpeg'},data:Buffer.from('test')});
  expect(denied.status()).toBe(403);
  expect((await upload(Buffer.from('unsupported test input'),randomUUID())).status()).toBe(400);
  expect((await gallery(page,visitId)).total).toBe(0);
  const bytes=await image('#665500'),cmd=randomUUID();
  const [one,two]=await Promise.all([upload(bytes,cmd),upload(bytes,cmd)]);
  const ids=await Promise.all([one,two].map(r=>data<{id:string}>(r)));expect(ids[0]!.id).toBe(ids[1]!.id);
  expect((await upload(bytes,randomUUID())).status()).toBe(200);
  expect((await gallery(page,visitId)).total).toBe(1);
  expect((await upload(await image('#113355'),cmd)).status()).toBe(409);
  await page.goto('/orders/'+intake.id);await page.getByTestId('order-composition').getByTestId('asset-number').click();const panel=page.locator('[data-visit="'+visitId+'"]');
  await panel.getByRole('button',{name:de.ppOpen}).click();await panel.getByRole('button',{name:de.ppEnlarge}).click();
  await page.getByRole('dialog').getByRole('button',{name:de.ppReplace}).click();const form=panel.locator('form');await form.getByLabel(de.ppReason).fill('TEST bessere Beleuchtung');
  const newer=await image('#113355');await form.getByLabel(de.ppChoose,{exact:true}).setInputFiles({name:'same-name.png',mimeType:'image/png',buffer:newer});
  await form.getByRole('button',{name:de.ppSave,exact:true}).click();await expect(form).toHaveCount(0);
  const current=await gallery(page,visitId);expect(current.total).toBe(1);expect(current.photos[0]?.replaces).toBe(ids[0]!.id);
  await panel.getByLabel(de.ppHistory).check();await expect(panel.locator('figure')).toHaveCount(2);
  expect((await gallery(page,visitId,true)).total).toBe(2);
  expect((await upload(await image('#cc4433'),randomUUID(),{replaces:ids[0]!.id,reason:'TEST obsolete'})).status()).toBe(409);
  await writeFile(info.outputPath('versions.json'),JSON.stringify({engine:info.project.name,invalid:400,rowsAfterInvalid:0,duplicateEntries:1,current:1,history:2,staleReplacement:409},null,2));
});
test('opens the visit-scoped USB picker and lets the employee cancel without creating a photograph',async({page},info)=>{
  await signIn(page,'reception',{navigate:false});
  const {intake}=await registered(page,'B2C',[{}]);
  await page.goto('/orders/'+intake.id);
  await page.getByTestId('order-composition').getByTestId('asset-number').click();
  const visit=page.locator('[data-visit]').first(),visitId=await visit.getAttribute('data-visit');
  await visit.getByRole('button',{name:de.ppOpen}).click();
  await visit.getByRole('button',{name:de.ppAdd}).click();
  const form=visit.locator('form');
  await form.getByRole('button',{name:de.ppDeviceImport}).click();
  await expect(form.getByRole('status')).toHaveText(de.ppDeviceWaiting);
  const pickers=()=>execFileSync('/bin/ps',['-axo','pid=,command='],{encoding:'utf8'}).split('\n')
    .filter(line=>line.includes(process.cwd()+'/.native/usb-photo de'))
    .map(line=>Number(line.trim().split(/\s+/,1)[0]));
  await expect.poll(pickers).toHaveLength(1);
  const [pickerPid]=pickers();
  const competing=async()=>post(page,'passport','device',{visitId,commandId:randomUUID(),stage:'before',angle:'overall',locale:'de'});
  // The browser cancel button aborts the request; the native helper must release the picker without exposing files.
  const busy=await competing();
  expect(busy.status()).toBe(409);expect(await busy.json()).toMatchObject({error:'DEVICE_BUSY'});
  const captureBusy=await post(page,'passport','capture',{visitId,commandId:randomUUID(),stage:'before',angle:'overall',locale:'de'});
  expect(captureBusy.status()).toBe(409);expect(await captureBusy.json()).toMatchObject({error:'DEVICE_BUSY'});
  await form.getByRole('button',{name:de.cancel,exact:true}).click();
  await expect(form).toHaveCount(0);
  await expect(visit).toContainText(de.ppEmpty);
  await expect.poll(pickers).not.toContain(pickerPid);
  expect((await gallery(page,visitId!)).total).toBe(0);
  await writeFile(info.outputPath('usb-cancel.json'),JSON.stringify({engine:info.project.name,pickerStarted:true,overlappingPicker:'DEVICE_BUSY',cancelledInBrowser:true,nativeProcessClosed:true,photosAfterCancel:0},null,2));
});


test('revoking an employee closes a waiting iPhone capture and releases the camera',async({page,browser},info)=>{
  const chief=await browser.newPage({baseURL:accessOrigin});
  try {
    await signIn(chief,'owner',{navigate:false});
    const {employee,csrfToken}=await signIn(page,'reception',{navigate:false});
    const {intake}=await registered(chief,'B2C',[{}]);
    const visitId=intake.items[0]!.photoVisitId!;
    expect(visitId).toBeTruthy();
    const command={visitId,stage:'before',angle:'overall',locale:'de',commandId:randomUUID()};
    // Keep the sender page independent of UI sign-out so only the server can cancel its native window.
    await page.goto('/brand/reschuhe-rs.svg');
    const pending=page.evaluate(async({command,csrfToken})=>{
      const r=await fetch('/api/passport/capture',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrfToken},
        body:JSON.stringify(command)});
      return {status:r.status,body:await r.json()};
    },{command,csrfToken});
    const camera=()=>execFileSync('/bin/ps',['-axo','command='],{encoding:'utf8'}).split('\n')
      .some(line=>line.includes(process.cwd()+'/.native/ReSchuhe Studio Camera.app/Contents/MacOS/visit-camera de'));
    await expect.poll(camera).toBe(true);
    const change={id:employee.id,displayName:employee.displayName,roles:employee.roles,locale:employee.locale};
    await data(await accessCommand(chief,'update-employee',{...change,active:false,expectedVersion:employee.version,commandId:randomUUID()}));
    await expect.poll(camera,{timeout:5000}).toBe(false);
    expect(await pending).toMatchObject({status:401,body:{error:'UNAUTHENTICATED'}});
    expect((await gallery(chief,visitId)).total).toBe(0);
    expect((await post(page,'passport','capture',command)).status()).toBe(401);
    await data(await accessCommand(chief,'update-employee',{...change,active:true,expectedVersion:employee.version+1,commandId:randomUUID()}));
    await writeFile(info.outputPath('capture-revocation.json'),JSON.stringify({
      browser:info.project.name,windowClosed:true,waitingCapture:401,retry:401,photos:0
    }));
  } finally { await chief.close(); }
});
