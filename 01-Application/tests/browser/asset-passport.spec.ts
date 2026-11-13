import { randomUUID,createHash } from 'node:crypto';
import { readFile,writeFile } from 'node:fs/promises';
import { test,expect,type Locator,type Page } from '@playwright/test';
import sharp from 'sharp';
import { accessOrigin,signIn,sessionState } from '../support/access-browser';
import { data,post,registered,service,tax,price,agree } from '../support/pricing-browser';
import { act,readBoard,readQueue,markReady } from '../support/pickup-browser';
import { openRestoredAtelier,takeAtelierBackup } from '../support/restored-atelier';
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
async function add(panel:Locator,m:Dictionary,stage:'before'|'after',bytes:Buffer,caption:string) {
  await panel.getByRole('button',{name:m.ppAdd,exact:true}).click();
  const form=panel.locator('form');
  await form.getByLabel(m.ppStage,{exact:true}).selectOption(stage);
  await form.getByLabel(m.ppChoose,{exact:true}).setInputFiles({name:'same-name.jpg',mimeType:'image/jpeg',buffer:bytes});
  await form.getByLabel(m.ppCaption,{exact:true}).fill(caption);
  await form.getByRole('button',{name:m.ppSave,exact:true}).click();
  await expect(form).toHaveCount(0);await expect(panel.getByRole('img',{name:caption,exact:true})).toBeVisible();
}
test('a single AS keeps before and after photos, condition and encoded bytes in their own visits through handover, access changes and restore',async({page,browser},info)=>{
  test.setTimeout(125000);
  const worker=await browser.newPage({baseURL:accessOrigin}),admin=await browser.newPage({baseURL:accessOrigin}),desk=await browser.newPage({baseURL:accessOrigin});
  try {
    await signIn(page,'management',{navigate:false});await signIn(worker,'processing',{navigate:false});await signIn(admin,'admin',{navigate:false});await signIn(desk,'reception',{navigate:false});
    const {intake}=await registered(page,'B2C',[{description:'TEST Leder-Sneaker',material:'Glattleder',category:'Sneaker',conditionNote:'TEST Kratzer an der Ferse'}]);
    const asset=intake.items[0]!,reference={id:asset.assetId!,accountId:intake.customer.id,kind:'B2C'};
    const visits=()=>post(page,'order-workspace','asset-history',{...reference,limit:20,offset:0}).then(r=>data<OrderPage<AssetVisit>>(r));
    const a=(await visits()).items[0]!;
    const originals=await Promise.all(['first-before','first-after','second-before','second-after'].map(n=>readFile('tests/fixtures/passport/'+n+'.jpg')));
    await desk.goto('/orders/'+intake.id);await desk.getByTestId('order-composition').getByTestId('asset-number').click();
    await expect(desk.getByTestId('asset-record')).toContainText(asset.assetNumber!);
    const url=desk.url(),aPanel=desk.locator('[data-visit="'+a.visitId+'"]');
    await expect(aPanel.locator('.pp-condition')).toContainText('TEST Kratzer');
    await aPanel.getByRole('button',{name:de.ppOpen}).click();
    await add(aPanel,de,'before',originals[0]!,'V1 · vor der Pflege');
    await add(aPanel,de,'after',originals[1]!,'V1 · nach der Pflege');
    const photosA=(await gallery(desk,a.visitId)).photos;
    expect(photosA).toHaveLength(2);
    const old=photosA.find(p=>p.stage==='before')!;
    expect(old).toMatchObject({width:560,height:560,author:'TEST reception'});
    const raw=(viewer:Page,visitId:string,photoId:string,variant:string,origin=accessOrigin)=>post(viewer,'passport','photo',{visitId,photoId,variant},origin);
    const firstPreview=await raw(desk,a.visitId,old.id,'display');
    expect(firstPreview.status()).toBe(200);expect(firstPreview.headers()['cache-control']).toContain('no-store');
    const md=await sharp(await firstPreview.body()).metadata();expect(md.exif).toBeUndefined();expect(md.orientation).toBeUndefined();
    expect((await raw(admin,a.visitId,old.id,'thumb')).status()).toBe(403);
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
    await workerForm.getByLabel(de.ppStage,{exact:true}).selectOption('after');
    await workerForm.getByLabel(de.ppCaption,{exact:true}).fill('V1 · nach der Pflege');
    await workerForm.getByLabel(de.ppChoose,{exact:true}).setInputFiles({name:'same-name.jpg',mimeType:'image/jpeg',buffer:originals[1]!});
    await workerForm.getByRole('button',{name:de.ppSave,exact:true}).click();
    await expect(queueItem.getByText(de.ppDuplicate,{exact:true})).toBeVisible();
    expect((await raw(worker,a.visitId,old.id,'original')).status()).toBe(403);
    const latest=(await readBoard(page,intake.id)).lots[0]!;
    const h=await data<PickupReceipt>(await act(page,{action:'pickup-issue',commandId:randomUUID(),orderId:intake.id,tag:lot.tag,
      expectedVersion:latest.placementVersion,qualityVersion:latest.qualityVersion,verified:true,recipient:'TEST handover'}));
    expect((await raw(worker,a.visitId,old.id,'thumb')).status()).toBe(403);
    const next=await data<PickupReceipt>(await act(desk,{action:'aftercare-visit',orderId:intake.id,tag:lot.tag,latestTag:lot.tag,commandId:randomUUID(),
      verified:true,condition:'TEST Neuer Abrieb an der Spitze'}));
    const [b,prior]=(await visits()).items;
    expect(prior?.visitId).toBe(a.visitId);expect(b!.orderNumber).toBe(next.visit!.number);expect(b!.orderId).not.toBe(a.orderId);
    expect(b!.item.assetId).toBe(asset.assetId);expect(b!.tag).not.toBe(lot.tag);
    await desk.goto('/orders/'+b!.orderId);await desk.getByTestId('order-composition').getByTestId('asset-number').click();
    await desk.getByRole('button',{name:de.russianLanguage,exact:true}).click();
    const bPanel=desk.locator('[data-visit="'+b!.visitId+'"]');
    await expect(bPanel.locator('.pp-condition')).toContainText('TEST Neuer Abrieb');
    await bPanel.getByRole('button',{name:ru.ppOpen}).click();await expect(bPanel).toContainText(ru.ppEmpty);
    await add(bPanel,ru,'before',originals[2]!,'V2 · до работ');await add(bPanel,ru,'after',originals[3]!,'V2 · после работ');
    await aPanel.getByRole('button',{name:ru.ppOpen}).click();await expect(aPanel.getByRole('img',{name:'V1 · vor der Pflege'})).toBeVisible();
    await expect(aPanel.locator('figure')).toHaveCount(2);await expect(bPanel.locator('figure')).toHaveCount(2);
    await expect(bPanel.getByText('V1 · vor der Pflege',{exact:false})).toHaveCount(0);
    await expect(aPanel.getByText('V2 · до работ',{exact:false})).toHaveCount(0);
    const photosB=(await gallery(page,b!.visitId)).photos;expect(photosB).toHaveLength(2);
    const wrongVisit=await raw(desk,b!.visitId,old.id,'display');expect(wrongVisit.status()).toBe(409);
    expect(wrongVisit.headers()['content-type']).toContain('application/json');
    await bPanel.getByRole('button',{name:ru.ppEnlarge}).first().click();
    const dlg=desk.getByRole('dialog');await expect(dlg.locator('img')).toBeVisible();
    const downloaded=desk.waitForEvent('download');await dlg.getByRole('button',{name:ru.ppOriginal}).click();
    const download=await downloaded;const file=info.outputPath('test-original.jpg');await download.saveAs(file);
    expect(hash(await readFile(file))).toBe(hash(originals[2]!));await dlg.getByRole('button',{name:ru.close}).click();
    await bPanel.screenshot({path:info.outputPath('visit-two-ru.png'),animations:'disabled'});
    await desk.setViewportSize({width:390,height:844});await desk.emulateMedia({reducedMotion:'reduce'});
    expect(await desk.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    const restored=await openRestoredAtelier(browser,takeAtelierBackup());
    try {
      const viewer=await restored.page();await restored.login(viewer,'reception');await viewer.goto(restored.origin+new URL(url).pathname+new URL(url).search);
      await expect(viewer.getByTestId('asset-record')).toContainText(asset.assetNumber!);
      for(const [rows,v,base] of [[photosA,a,0],[photosB,b!,2]] as const){
        for(const photo of rows){
          const original=await raw(viewer,v.visitId,photo.id,'original',restored.origin);
          expect(original.status()).toBe(200);expect(hash(await original.body())).toBe(hash(originals[base+(photo.stage==='after'?1:0)]!));
          for(const variant of ['thumb','display'])expect((await raw(viewer,v.visitId,photo.id,variant,restored.origin)).status()).toBe(200);
        }
      }
    }finally{await restored.close();}
    const guest=await browser.newPage({baseURL:accessOrigin});
    try {
      await guest.goto(url);await expect(guest.getByTestId('app-shell')).toHaveCount(0);await expect(guest.locator('input[type=password]')).toBeVisible();
      expect((await guest.request.post('/api/passport/photo',{headers:{Origin:accessOrigin},data:{visitId:a.visitId,photoId:old.id,variant:'thumb'}})).status()).toBe(401);
    }finally{await guest.close();}
    await writeFile(info.outputPath('two-visits.json'),JSON.stringify({engine:info.project.name,version:browser.version(),AS:asset.assetNumber,
      visits:[{RS:a.orderNumber,tag:a.tag,handover:h.code,condition:a.item.conditionNote,phases:photosA.map(i=>i.stage).sort()},
        {RS:b!.orderNumber,tag:b!.tag,condition:b!.item.conditionNote,phases:photosB.map(i=>i.stage).sort()}],
      originalsCheckedAfterRestore:4,displayAndThumbsCheckedAfterRestore:8,mismatchedVisitStatus:409,workerBeforeAssignment:403,
      assignedWorkerCanView:true,workerOriginal:403,workerAfterHandover:403,technicalAdmin:403,anonymous:401,metadataStripped:true,syntheticImages:true,mobileWidth:390},null,2));
  }finally{await worker.close();await admin.close();await desk.close();}
});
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
