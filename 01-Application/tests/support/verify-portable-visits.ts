import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {readFile,realpath,rename,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {chromium,webkit,expect,type Browser,type Locator,type Page,type TestInfo} from '@playwright/test';
import {russian as ru} from '../../src/localization/dictionaries/russian';
import type {AssetVisit,OrderDetail} from '../../src/order-workspace/order-contract';
import type {VisitPhoto} from '../../src/passport/photo-contract';
import {accessOrigin} from './access-browser';
import {data,post} from './pricing-browser';
import {openRestoredAtelier} from './restored-atelier';

type Engine = 'chromium'|'webkit';
type Variant = 'original'|'display'|'thumb';
type Fingerprint = {bytes:number;sha256:string};
type Case = {visit:AssetVisit;photos:VisitPhoto[]};
type PhotoCheck = {orderNumber:string;visitId:string;photoId:string;stage:string;variant:Variant;source:Fingerprint;restored:Partial<Record<Engine,Fingerprint>>};
type Transport = {root:string;mode:'rehearsal'|'external';archiveSha256:string;archiveBytes:number;payloadFiles:number;photoCount:number;volumeIdentityVerified:boolean;fsyncCompleted:boolean};
const fingerprint = (bytes:Buffer):Fingerprint => ({bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')});

async function decoded(image:Locator, width:number) {
  await expect(image).toHaveJSProperty('naturalWidth',width);
  await image.evaluate(async node=>{
    if (!(node instanceof HTMLImageElement)) throw Error('Expected an image');
    await node.decode();
  });
}

/** Observe the protected response already requested by this image in the UI. */
async function imageResponse(viewer:Page,visitId:string,photoId:string,variant:'display'|'thumb') {
  const response=await viewer.waitForResponse(r=>{
    if (new URL(r.url()).pathname!=='/api/passport/photo' || r.request().method()!=='POST') return false;
    const payload=r.request().postDataJSON();
    return payload.visitId===visitId && payload.photoId===photoId && payload.variant===variant;
  });
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toBe('image/jpeg');
  expect(response.headers()['cache-control']).toContain('no-store');
  return fingerprint(await response.body());
}

async function inspectVisit(viewer:Page,origin:string,record:Case,order:OrderDetail,checks:PhotoCheck[],engine:Engine) {
  const {visit,photos}=record;
  expect(await data<OrderDetail>(await post(viewer,'order-workspace','get-order',{id:visit.orderId},origin))).toEqual(order);
  await viewer.goto('/orders/'+visit.orderId);
  await expect(viewer.locator('main h1')).toHaveText(visit.orderNumber);
  await viewer.getByTestId('order-composition').getByTestId('asset-number').click();
  await expect(viewer.getByTestId('asset-record')).toContainText(visit.item.assetNumber!);
  const panel=viewer.locator('[data-visit="'+visit.visitId+'"]');
  await expect(panel).toContainText(visit.orderNumber);
  await expect(panel.locator('.pp-condition')).toContainText(visit.item.conditionNote!);
  const [thumbs]=await Promise.all([
    Promise.all(photos.map(photo=>imageResponse(viewer,visit.visitId,photo.id,'thumb'))),
    panel.getByRole('button',{name:ru.ppOpen,exact:true}).click(),
  ]);
  await expect(panel.locator('figure')).toHaveCount(photos.length);
  for (const [index,photo] of photos.entries()) {
    const tile=panel.locator('[data-phase="'+photo.stage+'"] [data-photo="'+photo.id+'"]');
    await decoded(tile.locator('img'),480);
    const [display]=await Promise.all([
      imageResponse(viewer,visit.visitId,photo.id,'display'),
      tile.getByRole('button',{name:ru.ppEnlarge}).click(),
    ]);
    const dialog=viewer.getByRole('dialog');
    await decoded(dialog.getByRole('img',{name:photo.caption,exact:true}),560);
    const download=viewer.waitForEvent('download');
    await dialog.getByRole('button',{name:ru.ppOriginal}).click();
    const file=await download;
    expect(file.suggestedFilename()).toBe('ReSchuhe-'+photo.id+'.heic');
    const local=await file.path();
    if (!local) throw Error('The restored original was not downloaded');
    const result={thumb:thumbs[index]!,display,original:fingerprint(await readFile(local))};
    for (const check of checks.filter(row=>row.photoId===photo.id)) {
      expect(result[check.variant],engine+' '+visit.orderNumber+' '+photo.stage+' '+check.variant).toEqual(check.source);
      check.restored[engine]=result[check.variant];
    }
    await dialog.getByRole('button',{name:ru.close,exact:true}).click();
  }
}

export async function verifyPortableVisits(browser:Browser,desk:Page,records:Case[],info:TestInfo) {
  const engine=browser.browserType().name();
  if (engine!=='chromium' && engine!=='webkit') throw Error('Unsupported browser');
  const source=await realpath(process.env.RS_DATA_ROOT!);
  expect(path.dirname(source)).toBe(await realpath(path.join(process.cwd(),'../.test-work')));
  expect(records).toHaveLength(2);
  expect(new Set(records.map(r=>r.visit.orderNumber)).size).toBe(2);
  expect(records[0]!.visit.item.assetId).toBe(records[1]!.visit.item.assetId);
  const orders:OrderDetail[]=[];
  const checks:PhotoCheck[]=[];
  for (const [index,{visit,photos}] of records.entries()) {
    orders.push(await data<OrderDetail>(await post(desk,'order-workspace','get-order',{id:visit.orderId},accessOrigin)));
    expect(photos.map(p=>p.stage).sort()).toEqual(['after','before']);
    for (const photo of photos) {
      for (const variant of ['original','display','thumb'] as const) {
        const response=await post(desk,'passport','photo',{visitId:visit.visitId,photoId:photo.id,variant});
        expect(response.status()).toBe(200);
        const original=fingerprint(await response.body());
        if (variant==='original') {
          const filename=(index===0?'first':'second')+'-'+photo.stage+'.heic';
          expect(original).toEqual(fingerprint(await readFile(path.join('tests/fixtures/passport',filename))));
        }
        checks.push({orderNumber:visit.orderNumber,visitId:visit.visitId,photoId:photo.id,stage:photo.stage,variant,source:original,restored:{}});
      }
    }
  }
  const carried:Transport=JSON.parse(execFileSync(process.execPath,['--conditions=react-server','--import','tsx','tests/support/portable-restore.ts'],{encoding:'utf8'}));
  expect(carried.mode).toBe(process.env.RS_F40_VOLUME?'external':'rehearsal');
  expect(carried.volumeIdentityVerified).toBe(carried.mode==='external');
  expect(carried.fsyncCompleted).toBe(true);
  expect(carried.photoCount).toBe(4);
  expect(carried.archiveBytes).toBeGreaterThan(0);
  expect(carried.archiveSha256).toMatch(/^[0-9a-f]{64}$/);
  const target=await realpath(carried.root);
  expect(target).not.toBe(source);
  expect(await realpath(path.join(target,'VisitPhotos'))).not.toBe(await realpath(path.join(source,'VisitPhotos')));
  const openers:Engine[]=[];
  const other=engine==='chromium'?webkit:chromium;
  const hidden=path.join(source,'offline-source-'+randomUUID());
  const livePhotos=path.join(source,'VisitPhotos');
  // Isolation guard above restricts this move to one disposable runner-owned source dataset.
  await rename(livePhotos,hidden);
  try {
    const restored=await openRestoredAtelier(browser,target);
    try {
      const alternate=await other.launch();
      try {
        for (const current of [browser,alternate]) {
          const name=current.browserType().name() as Engine;
          const viewer=await current.newPage({baseURL:restored.origin});
          try {
            await restored.login(viewer,'reception');
            for (const [index,record] of records.entries())
              await inspectVisit(viewer,restored.origin,record,orders[index]!,checks,name);
            openers.push(name);
          } finally {await viewer.close();}
        }
      } finally {await alternate.close();}
    } finally {await restored.close();}
  } finally {await rename(hidden,livePhotos);}
  expect(openers.sort()).toEqual(['chromium','webkit']);
  expect(checks).toHaveLength(12);
  expect(checks.every(c=>c.restored.chromium && c.restored.webkit)).toBe(true);
  await writeFile(info.outputPath('portable-restore.json'),JSON.stringify({
    engine,browserVersion:browser.version(),mode:carried.mode,archiveBytes:carried.archiveBytes,archiveSha256:carried.archiveSha256,
    volumeIdentityVerified:carried.volumeIdentityVerified,fsyncCompleted:carried.fsyncCompleted,payloadFiles:carried.payloadFiles,
    assetNumber:records[0]!.visit.item.assetNumber,openers,visits:records.map(({visit})=>({
      orderNumber:visit.orderNumber,orderId:visit.orderId,visitId:visit.visitId,tag:visit.tag,condition:visit.item.conditionNote,
    })),ordersMatched:orders.length,originals:4,workingVersions:8,photoHashes:checks,sourceAndRestoredMatch:true,
    sourcePhotosOfflineDuringBrowserChecks:true,
  },null,2)+'\n');
}
