import { test, expect, type Page, type Locator } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import sharp from 'sharp';
import { BinaryBitmap, Code128Reader, HybridBinarizer, RGBLuminanceSource } from '@zxing/library';
import { accessOrigin, signIn } from '../support/access-browser';
import { registered, agree, service, price, tax, data, post, get } from '../support/pricing-browser';
import type { QueuePage, QueueLot } from '../../src/processing/queue-contract';
import type { PickupOrder, PickupReceipt } from '../../src/pickup/pickup-contract';
import { german as de, type Dictionary } from '../../src/localization/dictionaries/german';
import { russian as ru } from '../../src/localization/dictionaries/russian';

test.use({deviceScaleFactor:2});
const act=(page:Page,input:Record<string,unknown>)=>post(page,'processing','actions',input);
const readBoard=(page:Page,orderId:string)=>act(page,{action:'pickup-order',orderId}).then(response=>data<PickupOrder>(response));
const readQueue=(page:Page,number:string)=>post(page,'processing','queue',{query:number}).then(response=>data<QueuePage>(response));
const desk=(page:Page)=>page.getByTestId('pickup-desk');
const row=(page:Page,tag:string)=>desk(page).locator('[data-pickup-tag="'+tag+'"]');

async function markReady(manager:Page, worker:Page, rs:string, initial:QueueLot) {
  await data(await act(worker,{action:'claim',lotId:initial.id,commandId:randomUUID(),expectedVersion:0}));
  for(const line of initial.services){
    for(const [i,action] of ['start','finish'].entries())await data(await act(worker,{action,commandId:randomUUID(),lotId:initial.id,lineId:line.lineId,expectedVersion:i,assignmentVersion:1}));
  }
  for(const [action,actor] of [['qc-submit',worker],['qc-pass',manager]] as const){
    const current=(await readQueue(manager,rs)).lots.find(l=>l.id===initial.id)!;
    await data(await act(actor,{action,commandId:randomUUID(),lotId:initial.id,assignmentVersion:1,expectedVersion:current.quality.version,scopeKey:current.quality.scopeKey}));
  }
}
async function decodeInk(barcode:Locator,path?:string) {
  const {data:pixels,info}=await sharp(await barcode.screenshot({path,animations:'disabled'})).removeAlpha().greyscale().raw().toBuffer({resolveWithObject:true});
  const source=new RGBLuminanceSource(new Uint8ClampedArray(pixels),info.width,info.height);
  return new Code128Reader().decode(new BinaryBitmap(new HybridBinarizer(source))).getText();
}
async function scan(page:Page,code:string,labels:Dictionary=de) {
  const input=desk(page).getByLabel(labels.puScanLabel);
  await input.fill('');
  await input.pressSequentially(code);await input.press('Enter');
}
async function place(page:Page,tag:string,shelf:string,moving=false) {
  await row(page,tag).getByRole('button',{name:moving?de.puMove:de.puPlace,exact:true}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByLabel(de.puPickShelf).fill(shelf);
  await dialog.getByRole('button',{name:de.qConfirm,exact:true}).click();
  await expect(row(page,tag).locator('.pu-location')).toContainText(shelf);
}
async function enterConfirmation(page:Page,tag:string,labels:Dictionary) {
  await row(page,tag).getByRole('button',{name:labels.puIssue,exact:true}).click();
  const dialog=page.getByRole('dialog');
  const confirm=dialog.getByRole('button',{name:labels.puConfirm,exact:true});
  await expect(confirm).toBeDisabled();
  await dialog.getByLabel(labels.puRecipient,{exact:true}).fill('TEST Vereinsvertretung');
  await dialog.getByLabel(labels.puVerified,{exact:true}).check();
  return confirm;
}

test('08 Atelier numbers, prints and scans real labels; two counters hand out 22 once and keep 8 on their shelf',async({page,browser},info)=>{
  test.setTimeout(95000);
  await signIn(page,'management',{navigate:false});
  const reception=await browser.newPage({baseURL:accessOrigin}),worker=await browser.newPage({baseURL:accessOrigin});
  try{
    await signIn(reception,'reception',{navigate:false});await signIn(worker,'processing',{navigate:false});
    const {intake}=await registered(page,'B2B',[{mode:'group',quantity:30,category:'Lederschuhe'}]);
    const orderId=intake.id,rs=intake.number!,root=(await readBoard(page,orderId)).lots[0]!.tag;
    await page.goto('/orders/'+orderId);
    await desk(page).locator('summary').filter({hasText:de.puShelves}).click();
    for(const [i,name] of ['Ausgabetheke','Regal Nord · Fach 2'].entries()){
      await desk(page).getByLabel(de.puShelfName).fill(name);
      await desk(page).getByRole('button',{name:de.puNewShelf,exact:true}).click();
      await expect(desk(page).locator('.pu-feedback')).toContainText('P-000'+(i+1));
    }
    await desk(page).getByRole('button',{name:de.puShelfLabel+' P-0002'}).click();
    expect(await decodeInk(page.getByTestId('print-label-preview').locator('svg'))).toBe('P-0002');
    await page.getByRole('dialog').getByRole('button',{name:de.close}).click();
    await place(page,root,'P-0001');
    await scan(page,root);await expect(row(page,root)).toContainText(de.puNotReady);
    const catalog=await service(page),taxRule=await tax(page),rate=await price(page,catalog.receipt.entityId,taxRule.receipt.entityId,{kind:'B2B'});
    await agree(page,intake,catalog.receipt.entityId,rate.entityId);
    const agreed=(await get(page,orderId)).acceptance;
    const ancestor=(await readQueue(page,rs)).lots[0]!;
    await data(await act(page,{action:'split',lotId:ancestor.id,expectedVersion:0,commandId:randomUUID(),first:22,second:8}));
    const current=(await readQueue(page,rs)).lots as [QueueLot,QueueLot];
    const [large,small]=current;
    expect(new Set([root,large.tag,small.tag]).size).toBe(3);
    await scan(page,root);
    await expect(desk(page)).toContainText(de.puRetired);
    await expect(desk(page).getByRole('button',{name:de.puIssue})).toHaveCount(0);
    await place(page,small.tag,'P-0002',true);
    for(const lot of current)await markReady(page,worker,rs,lot);
    await row(page,large.tag).getByRole('button',{name:de.puPrintTag,exact:true}).click();
    const preview=page.getByTestId('print-label-preview');
    const firstCode=await decodeInk(preview.locator('svg'));expect(firstCode).toBe(large.tag);
    await preview.screenshot({path:info.outputPath('part-label.png')});
    await page.emulateMedia({media:'print'});
    const sheet=page.locator('body > .pu-print-sheet');
    await expect(sheet).toBeVisible();await expect(page.getByTestId('app-shell')).toBeHidden();
    await sheet.locator('.pu-label').screenshot({path:info.outputPath('print-label.png')});
    const printedCode=await decodeInk(sheet.locator('svg'),info.outputPath('print-code.png'));
    if(info.project.name==='chromium')await page.pdf({path:info.outputPath('part-label.pdf'),format:'A6',printBackground:true});
    expect(printedCode).toBe(firstCode);
    await page.emulateMedia({media:'screen'});await page.getByRole('dialog').getByRole('button',{name:de.close}).click();
    await row(page,large.tag).getByRole('button',{name:de.puPrintTag,exact:true}).click();
    expect(await decodeInk(preview.locator('svg'))).toBe(printedCode);
    await page.getByRole('dialog').getByRole('button',{name:de.close}).click();
    await reception.goto('/orders');await reception.getByRole('button',{name:de.russianLanguage,exact:true}).click();
    await Promise.all([scan(page,printedCode),scan(reception,printedCode,ru)]);
    const buttons=await Promise.all([enterConfirmation(page,large.tag,de),enterConfirmation(reception,large.tag,ru)]);
    await expect(reception.getByRole('dialog')).toContainText(ru.puAfter+' · 8 пар');
    let arrived=0,release!:()=>void;
    const barrier=new Promise<void>(resolve=>{release=resolve;});
    for(const station of [page,reception])await station.route('**/api/processing/actions',async route=>{
      if(route.request().postDataJSON().action==='pickup-issue'){
        if(++arrived===2)release();await barrier;
      }
      await route.continue();
    });
    const responses=await Promise.all([page,reception].map(async(station,i)=>{
      const result=station.waitForResponse(r=>r.url().endsWith('/api/processing/actions')&&r.request().postDataJSON().action==='pickup-issue');
      await buttons[i]!.click();return await result;
    }));
    expect(responses.map(r=>r.status()).sort()).toEqual([200,409]);
    const denied=responses.find(r=>r.status()===409)!;expect((await denied.json()).error).toBe('ALREADY_ISSUED');
    const receipt=(await responses.find(r=>r.status()===200)!.json()).data as PickupReceipt;
    await expect(desk(reception).getByTestId('pickup-counts')).toContainText(ru.puIssued+' 22 пары');
    await expect(desk(reception).getByTestId('pickup-counts')).toContainText(ru.puInStudio+' 8 пар');
    await expect(row(reception,small.tag).locator('.pu-location')).toContainText('P-0002 · Regal Nord · Fach 2');
    await expect(desk(reception).locator('[data-pickup-tag]').first()).toHaveAttribute('data-pickup-tag',small.tag);
    await scan(reception,printedCode,ru);
    await expect(desk(reception)).toContainText(ru.puAlready+' '+large.tag+' · '+receipt.code);
    await expect(desk(reception).getByRole('button',{name:ru.puIssue,exact:true})).toHaveCount(0);
    // A keyboard scanner sends a second full code and Enter without first clicking elsewhere.
    await reception.keyboard.type(printedCode);await reception.keyboard.press('Enter');
    await expect(desk(reception).getByLabel(ru.puScanLabel)).toHaveValue(printedCode);
    await expect(desk(reception)).toContainText(ru.puAlready);
    expect(arrived).toBe(2);
    for(const [station,language] of [[reception,'ru'],[page,'de']] as const){
      const counts=desk(station).getByTestId('pickup-counts');
      await expect(counts.locator('rs-readout')).toHaveCount(2);
      await expect(counts.locator('rs-readout[rolling]')).toHaveCount(0);
      await desk(station).screenshot({path:info.outputPath('remaining-eight-'+language+'.png'),animations:'disabled'});
    }
    await expect(reception.getByRole('row').filter({has:reception.getByTestId('order-row').filter({hasText:rs})})).toContainText(ru.puPartial);
    await reception.goto('/orders/'+orderId);
    await expect(row(reception,small.tag)).toContainText('P-0002 · Regal Nord · Fach 2');
    await expect(reception.getByTestId('order-processing-summary')).toContainText(ru.puPartial);
    await reception.setViewportSize({width:390,height:844});
    await reception.emulateMedia({reducedMotion:'reduce'});
    await scan(reception,small.tag,ru);
    await expect(row(reception,small.tag).locator('.pu-location')).toContainText('P-0002');
    expect(await desk(reception).evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    const board=await readBoard(reception,orderId);
    expect(board.lots).toMatchObject([{tag:large.tag,issued:{code:receipt.code}},{tag:small.tag,issued:null}]);
    expect((await readQueue(page,rs)).lots.map(l=>l.tag)).toEqual([small.tag]);
    expect((await get(page,orderId)).acceptance).toEqual(agreed);
    await writeFile(info.outputPath('pickup-proof.json'),JSON.stringify({
      engine:info.project.name,order:rs,parentTag:root,printedAndDecoded:printedCode,remainingTag:small.tag,
      issuedPairs:22,remainingPairs:8,remainingShelf:board.lots[1]!.shelf,receipt:receipt.code,
      simultaneousConfirmations:responses.map(r=>r.status()).sort(),extraIssuesAfterRepeatScan:arrived-2,
      sameTagOnReprint:true,priceSnapshotPreserved:true,
    },null,2)+'\n');
  }finally{await Promise.all([reception.close(),worker.close()]);}
});

test('08 a lost handover reply can be recovered from the orders list with the same number',async({page,browser},info)=>{
  await signIn(page,'management',{navigate:false});
  const worker=await browser.newPage({baseURL:accessOrigin});
  try {
    await signIn(worker,'processing',{navigate:false});
    const {intake}=await registered(page,'B2C',[{}]);
    const catalog=await service(page),taxRule=await tax(page),rate=await price(page,catalog.receipt.entityId,taxRule.receipt.entityId);
    await agree(page,intake,catalog.receipt.entityId,rate.entityId);
    const lot=(await readQueue(page,intake.number!)).lots[0]!;
    await markReady(page,worker,intake.number!,lot);
    await page.goto('/orders/'+intake.id);
    await scan(page,lot.tag);
    const button=await enterConfirmation(page,lot.tag,de);
    const attempts:Record<string,unknown>[]=[],receipts:string[]=[];
    await page.route('**/api/processing/actions',async route=>{
      const request=route.request().postDataJSON();
      if(request.action!=='pickup-issue')return route.continue();
      attempts.push(request);
      const response=await route.fetch();
      expect(response.status()).toBe(200);
      const result=await response.json();
      receipts.push(result.data.code);
      if(attempts.length===1)await route.abort('failed');
      else await route.fulfill({response});
    });
    await button.click();
    await expect(desk(page).getByRole('status').filter({hasText:de.qUnknown})).toBeVisible();
    await page.getByRole('navigation').getByRole('link',{name:de.navOrders,exact:true}).click();
    await expect(page).toHaveURL(/\/orders$/);
    await desk(page).getByRole('button',{name:de.retry,exact:true}).click();
    await expect(desk(page).locator('.pu-feedback')).toContainText(de.puIssueNumber);
    expect(attempts).toHaveLength(2);expect(attempts[1]).toEqual(attempts[0]);
    expect(receipts).toHaveLength(2);expect(receipts[1]).toBe(receipts[0]);
    await scan(page,lot.tag);await expect(desk(page)).toContainText(de.puAlready+' '+lot.tag+' · '+receipts[0]);
    const board=await readBoard(page,intake.id);expect(board.lots).toHaveLength(1);
    expect(board.lots[0]).toMatchObject({quantity:1,tag:lot.tag,issued:{code:receipts[0]}});
    await writeFile(info.outputPath('lost-reply.json'),JSON.stringify({engine:info.project.name,tag:lot.tag,
      attempts:attempts.length,sameCommand:true,receipts,issuedPairs:1,remainingPairs:0},null,2)+'\n');
  } finally {await worker.close();}
});
