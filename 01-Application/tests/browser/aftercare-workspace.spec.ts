import { expect, test, type Browser, type Locator, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { accessOrigin, signIn } from '../support/access-browser';
import { agree, data, get, post, price, service, tax } from '../support/pricing-browser';
import { act, decodeInk, desk, markReady, readBoard, readQueue, row, scan } from '../support/pickup-browser';
import type { PickupReceipt } from '../../src/pickup/pickup-contract';
import type { OrderDetail } from '../../src/order-workspace/order-contract';
import type { AftercareView } from '../../src/pickup/aftercare-contract';
import { german as de } from '../../src/localization/dictionaries/german';
import { russian as ru } from '../../src/localization/dictionaries/russian';

const after=(p:Page)=>desk(p).getByTestId('aftercare-panel');
const detail=(p:Page,id:string)=>post(p,'order-workspace','get-order',{id}).then(r=>data<OrderDetail>(r));
const view=(p:Page,orderId:string,tag:string)=>act(p,{action:'aftercare-get',orderId,tag}).then(r=>data<AftercareView>(r));

const firstDefects=[
  {kind:'scratch',zone:'toe',side:'right'},{kind:'scuff',zone:'sole',side:'both'},
] as const;
const secondDefects=[
  {kind:'openSeam',zone:'heel',side:'left'},{kind:'discoloration',zone:'lining',side:'right'},
] as const;

async function addDefect(form:Locator,defect:{kind:string;zone:string;side:string}) {
  await form.getByTestId('defect-add').click();
  const row=form.getByTestId('defect-row').last();
  await expect(row.getByTestId('defect-kind')).toBeFocused();
  await row.getByTestId('defect-kind').selectOption(defect.kind);
  await row.getByTestId('defect-zone').selectOption(defect.zone);
  await row.getByTestId('defect-side').selectOption(defect.side);
}

async function issuedPair(manager:Page,browser:Browser) {
  const worker=await browser.newPage({baseURL:accessOrigin});
  try {
    await signIn(manager,'management',{navigate:false});
    await signIn(worker,'processing',{navigate:false});
    const client=await data<{accountId:string}>(await post(manager,'customer-workspace','create-private',
      {commandId:randomUUID(),displayName:'TEST Mehrfachbefund '+randomUUID().slice(0,8)}),201);
    const draft=await data<{orderId:string}>(await post(manager,'order-workspace','create-draft',
      {commandId:randomUUID(),accountId:client.accountId,kind:'B2C'}),201);
    await manager.goto('/orders/'+draft.orderId);
    await manager.getByTestId('order-item-add').click();
    const editor=manager.getByTestId('order-editor');
    await editor.getByTestId('shoe-manual').locator('summary').click();await editor.getByTestId('order-field-category').fill('Sneaker');
    await editor.getByTestId('order-field-description').fill('Glattleder-Sneaker');
    await editor.getByTestId('visit-note').locator('summary').click();await editor.getByTestId('order-field-conditionNote').fill('Царапина на носке правой полупары');
    for (const defect of firstDefects) await addDefect(editor,defect);
    await editor.getByTestId('order-item-save').click();
    await manager.getByTestId('order-review').click();
    await manager.getByTestId('intake-shelf-1').fill('P-0001');
    await manager.getByTestId('order-register').click();
    await expect(manager.getByTestId('order-number')).toHaveText(/^RS-/);
    const intake=await detail(manager,draft.orderId);
    expect(intake.items[0]?.defects).toEqual(firstDefects);
    const catalog=await service(manager),taxRule=await tax(manager),rate=await price(manager,catalog.receipt.entityId,taxRule.receipt.entityId);
    await agree(manager,intake,catalog.receipt.entityId,rate.entityId);
    const lot=(await readQueue(manager,intake.number!)).lots[0]!;
    await markReady(manager,worker,intake.number!,lot);
    await manager.goto('/orders/'+intake.id);
    await row(manager,lot.tag).getByRole('button',{name:de.puPrintTag,exact:true}).click();
    const oldTag=await decodeInk(manager.getByTestId('print-label-preview').locator('svg'));
    expect(oldTag).toBe(lot.tag);
    await manager.getByRole('dialog').getByRole('button',{name:de.close}).click();
    const current=(await readBoard(manager,intake.id)).lots[0]!;
    const handover=await data<PickupReceipt>(await act(manager,{action:'pickup-issue',commandId:randomUUID(),orderId:intake.id,tag:oldTag,
      expectedVersion:current.placementVersion,qualityVersion:current.qualityVersion,verified:true,recipient:'TEST Abholung'}));
    return {intake,oldTag,handover:handover.code};
  } finally {await worker.close();}
}

test('09 an old printed label finds its handover; a complaint, new intake and decision retain the original AS and both order histories',async({page,browser},info)=>{
  test.setTimeout(80000);
  const {intake,oldTag,handover}=await issuedPair(page,browser);
  const acceptance=(await get(page,intake.id)).acceptance;
  const reception=await browser.newPage({baseURL:accessOrigin});
  try {
    await signIn(reception,'reception',{navigate:false});await reception.goto('/orders');
    await reception.getByRole('button',{name:de.russianLanguage,exact:true}).click();
    await scan(reception,oldTag,ru);
    const sourceLink=after(reception).getByRole('link',{name:ru.acSource+' · '+intake.number});
    await expect(sourceLink).toHaveAttribute('href','/orders/'+intake.id);
    await expect(after(reception)).toContainText(handover);
    await sourceLink.click();
    await expect(reception.getByRole('heading',{name:intake.number!,exact:true})).toBeVisible();
    await scan(reception,oldTag,ru);
    await after(reception).getByRole('button',{name:ru.acClaim,exact:true}).click();
    const dlg=reception.getByRole('dialog'),reason='После выдачи отошёл шов на левой пятке.';
    await expect(dlg.getByRole('button',{name:ru.acCreate})).toBeDisabled();
    await dlg.getByLabel(ru.acReason).fill(reason);await dlg.getByRole('button',{name:ru.acCreate}).click();
    const open=after(reception).locator('[data-claim]').first();
    await expect(open).toContainText(reason);
    const code=(await open.getAttribute('data-claim'))!;
    const firstView=await view(reception,intake.id,oldTag);
    expect(firstView).toMatchObject({claimCount:1,asset:{inStudio:false},claims:[{code,resolution:null,visit:null}]});
    await expect(open.getByRole('button',{name:ru.acClose})).toHaveCount(0);
    await after(reception).screenshot({path:info.outputPath('original-claim-ru.png'),animations:'disabled'});
    await open.getByRole('button',{name:ru.acForClaim,exact:true}).click();
    await expect(dlg).toContainText(intake.items[0]!.assetNumber!);
    await expect(dlg.getByRole('button',{name:ru.acReceive})).toBeDisabled();
    const condition='Левая пятка, шов открыт на 8 мм. / Влажная при приёмке';
    await dlg.getByTestId('visit-note').locator('summary').click();await dlg.getByLabel(ru.acCondition).fill('Левая пятка, шов открыт на 8 мм.');
    await dlg.getByLabel('Влажная при приёмке').check();
    await expect(dlg.getByLabel(ru.acCondition)).toHaveValue(condition);
    await dlg.getByLabel(ru.acIdentity).check();
    for (const defect of secondDefects) await addDefect(dlg,defect);
    await dlg.getByTestId('defect-add').click();
    await dlg.getByRole('button',{name:ru.damageRemove+' 3',exact:true}).click();
    await expect(dlg.getByTestId('defect-row')).toHaveCount(2);
    await expect(dlg.getByTestId('defect-add')).toBeFocused();
    const register=dlg.getByRole('button',{name:ru.acReceive,exact:true});
    await expect(register).toBeDisabled();
    await dlg.getByTestId('return-shelf').fill('P-9999');
    await register.click();
    await expect(dlg.getByRole('status')).toContainText(ru.puShelfMissing);
    expect((await view(reception,intake.id,oldTag)).asset?.inStudio).toBe(false);
    await dlg.getByLabel(ru.shelfZone).selectOption('B');
    await dlg.getByLabel(ru.shelfNumber).selectOption('B-01');
    await dlg.getByTestId('defect-side').first().selectOption('');
    await expect(register).toBeDisabled();
    await dlg.getByTestId('defect-side').first().selectOption('left');
    await dlg.getByRole('button',{name:ru.acReceive}).click();
    const nextLink=desk(reception).getByRole('link',{name:new RegExp(ru.acOpenVisit)});
    await expect(nextLink).toBeVisible();
    const linked=(await view(reception,intake.id,oldTag)).claims[0]!.visit!;
    expect(linked.orderId).not.toBe(intake.id);expect(linked.number).not.toBe(intake.number);expect(linked.tag).not.toBe(oldTag);
    await nextLink.click();await expect(reception.getByRole('heading',{name:linked.number,exact:true})).toBeVisible();
    const newLot=row(reception,linked.tag);
    await expect(newLot).toContainText(intake.items[0]!.assetNumber!);
    await expect(newLot.getByRole('link',{name:ru.acOrigin+' · '+intake.number})).toHaveAttribute('href','/orders/'+intake.id);
    await expect(newLot).toContainText(code);await expect(reception.getByTestId('order-composition')).toContainText(condition);
    const repeat=await detail(reception,linked.orderId);
    expect(repeat.items[0]).toMatchObject({defects:secondDefects,conditionNote:condition});
    expect((await readBoard(reception,linked.orderId)).lots[0]).toMatchObject({shelf:{name:'B-01'},placementVersion:1});
    expect((await readBoard(reception,intake.id)).lots[0]?.shelf?.code).toBe('P-0001');
    expect(repeat.items[0]!.assetId).toBe(intake.items[0]!.assetId);expect(repeat.customer.id).toBe(intake.customer.id);
    const original=await detail(reception,intake.id);expect(original.items).toEqual(intake.items);
    expect((await get(page,intake.id)).acceptance).toEqual(acceptance);
    expect((await get(page,linked.orderId)).acceptance).toBeNull();
    await expect(desk(reception).locator('rs-readout[rolling]')).toHaveCount(0);
    await desk(reception).screenshot({path:info.outputPath('repeat-visit-ru.png'),animations:'disabled'});
    await newLot.getByRole('button',{name:ru.puPrintTag,exact:true}).click();
    expect(await decodeInk(reception.getByTestId('print-label-preview').locator('svg'))).toBe(linked.tag);
    await dlg.getByRole('button',{name:ru.close}).click();
    await scan(reception,oldTag,ru);
    await expect(desk(reception).getByRole('alert')).toContainText(ru.puWrongOrder);
    await expect(desk(reception).getByRole('alert').getByRole('link')).toHaveAttribute('href','/orders/'+intake.id);
    await expect(desk(reception).getByRole('button',{name:ru.puIssue,exact:true})).toHaveCount(0);
    await reception.getByTestId('order-composition').locator('a[href*="/assets/"]').first().click();
    const history=reception.getByTestId('asset-history');
    await expect(history).toContainText(intake.number!);await expect(history).toContainText(linked.number);
    await expect(history).toContainText(oldTag);await expect(history).toContainText(linked.tag);
    await reception.reload();
    const oldInspection=history.locator('[data-visit]').filter({hasText:oldTag}).locator('.pp-condition');
    const newInspection=history.locator('[data-visit]').filter({hasText:linked.tag}).locator('.pp-condition');
    await expect(oldInspection).toContainText('Царапина на носке правой полупары');
    await expect(oldInspection.getByRole('listitem')).toHaveText([
      [ru.damageScratch,ru.defectToe,ru.defectRight].join(' · '),[ru.damageScuff,ru.defectSole,ru.defectBoth].join(' · ')]);
    await expect(newInspection).toContainText(condition);
    await expect(newInspection.getByRole('listitem')).toHaveText([
      [ru.damageOpenSeam,ru.defectHeel,ru.defectLeft].join(' · '),[ru.damageDiscoloration,ru.defectLining,ru.defectRight].join(' · ')]);
    await writeFile(info.outputPath('visit-inspections.json'),JSON.stringify({browser:info.project.name,asset:repeat.items[0]!.assetNumber,
      first:{rs:intake.number,tag:oldTag,shelf:'P-0001',defects:original.items[0]!.defects},
      second:{rs:linked.number,tag:linked.tag,shelf:'B-01',defects:repeat.items[0]!.defects},unchangedFirstVisit:true},null,2)+'\n');
    await history.screenshot({path:info.outputPath('asset-visits-ru.png'),animations:'disabled'});
    await page.goto('/orders');await scan(page,oldTag);
    const caseRow=after(page).locator('[data-claim="'+code+'"]');
    await caseRow.getByRole('button',{name:de.acClose,exact:true}).click();
    const outcome='Naht geprüft und mit dem Kunden nachbesprochen.';
    await page.getByRole('dialog').getByLabel(de.acOutcome).fill(outcome);
    await page.getByRole('dialog').getByRole('button',{name:de.acResolve}).click();
    await expect(caseRow).toContainText(outcome);
    await after(page).screenshot({path:info.outputPath('claim-decision-de.png'),animations:'disabled'});
    await reception.goto('/orders');await reception.setViewportSize({width:390,height:844});
    await reception.emulateMedia({reducedMotion:'reduce'});await scan(reception,oldTag,ru);
    await expect(after(reception)).toContainText(ru.acClosed);await expect(after(reception)).toContainText(outcome);
    await expect(after(reception).getByRole('link',{name:ru.acSource+' · '+intake.number})).toHaveAttribute('href','/orders/'+intake.id);
    await expect(after(reception).getByRole('button',{name:ru.acVisit,exact:true})).toHaveCount(0);
    expect(await after(reception).evaluate(el=>el.scrollWidth<=el.clientWidth+1)).toBe(true);
    await writeFile(info.outputPath('aftercare.json'),JSON.stringify({engine:info.project.name,customer:intake.customer.number,
      originalOrder:intake.number,oldTag,handover,asset:intake.items[0]!.assetNumber,newOrder:linked.number,newTag:linked.tag,
      assetAtNewIntake:repeat.items[0]!.assetNumber,claim:code,resolved:true,originalSnapshotPreserved:true,
      independentIntakeCondition:true,decodedBothLabels:true,originalLookupAfterRepeat:true},null,2)+'\n');
  } finally {await reception.close();}
});

test('09 a normal return after a lost reply recovers the same visit, with no claim or duplicate AS',async({page,browser},info)=>{
  const {intake,oldTag}=await issuedPair(page,browser);
  await page.goto('/orders');await scan(page,oldTag);
  await after(page).getByRole('button',{name:de.acVisit,exact:true}).click();
  const dialog=page.getByRole('dialog');
  await dialog.getByTestId('visit-note').locator('summary').click();await dialog.getByLabel(de.acCondition).fill('TEST Zustand geprüft');
  await dialog.getByTestId('return-shelf').fill('P-0001');
  await dialog.getByLabel(de.acIdentity).check();
  const attempts:Record<string,unknown>[]=[],saved:PickupReceipt[]=[];
  await page.route('**/api/processing/actions',async route=>{
    const request=route.request().postDataJSON();
    if(request.action!=='aftercare-visit')return route.continue();
    attempts.push(request);
    const response=await route.fetch();expect(response.status()).toBe(200);
    saved.push((await response.json()).data);
    if(attempts.length===1)await route.abort('failed');else await route.fulfill({response});
  });
  await dialog.getByRole('button',{name:de.acReceive}).click();
  await expect(dialog).toContainText(de.qUnknown);
  await dialog.getByRole('button',{name:de.retry,exact:true}).click();
  await expect(dialog).toBeHidden();
  await expect(desk(page).getByRole('link',{name:new RegExp(de.acOpenVisit)})).toBeVisible();
  expect(attempts).toHaveLength(2);expect(attempts[1]).toEqual(attempts[0]);expect(saved[1]).toEqual(saved[0]);
  const current=await view(page,intake.id,oldTag);
  expect(current.claims).toHaveLength(0);expect(current.asset?.latest).toEqual(saved[0]!.visit);
  await writeFile(info.outputPath('ordinary-retry.json'),JSON.stringify({engine:info.project.name,
    asset:intake.items[0]!.assetNumber,oldTag,newOrder:saved[0]!.code,newTag:saved[0]!.visit!.tag,
    attempts:2,sameReceipt:true,claims:current.claimCount},null,2)+'\n');
});

test('09 an old label can open a third visit only after reception sees the intervening handover',async({page,browser},info)=>{
  test.setTimeout(60000);
  const {intake,oldTag}=await issuedPair(page,browser);
  const reception=await browser.newPage({baseURL:accessOrigin}),worker=await browser.newPage({baseURL:accessOrigin});
  try {
    await signIn(reception,'reception',{navigate:false});await signIn(worker,'processing',{navigate:false});
    await reception.goto('/orders');await scan(reception,oldTag);
    await after(reception).getByRole('button',{name:de.acVisit,exact:true}).click();
    const dialog=reception.getByRole('dialog'),confirm=dialog.getByRole('button',{name:de.acReceive});
    await dialog.getByTestId('visit-note').locator('summary').click();await dialog.getByLabel(de.acCondition).fill('TEST Zustand geprüft');
  await dialog.getByTestId('return-shelf').fill('P-0001');
  await dialog.getByLabel(de.acIdentity).check();
    const second=(await data<PickupReceipt>(await act(page,{action:'aftercare-visit',orderId:intake.id,tag:oldTag,
      latestTag:oldTag,claim:null,shelf:'P-0001',condition:'TEST zweiter Termin',verified:true,commandId:randomUUID()}))).visit!;
    const secondOrder=await detail(page,second.orderId);
    const catalog=await service(page),taxRule=await tax(page),rate=await price(page,catalog.receipt.entityId,taxRule.receipt.entityId);
    await agree(page,secondOrder,catalog.receipt.entityId,rate.entityId);
    await markReady(page,worker,second.number,(await readQueue(page,second.number)).lots[0]!);
    const done=(await readBoard(page,second.orderId)).lots[0]!;
    await data(await act(page,{action:'pickup-issue',orderId:second.orderId,tag:second.tag,qualityVersion:done.qualityVersion,
      expectedVersion:done.placementVersion,verified:true,recipient:'TEST Abholer',commandId:randomUUID()}));
    const request=()=>reception.waitForResponse(r=>r.url().endsWith('/api/processing/actions')&&r.request().postDataJSON().action==='aftercare-visit');
    const stale=request();await confirm.click();expect((await stale).status()).toBe(409);
    await expect(dialog).toContainText(de.acChanged);
    await expect(dialog.getByRole('link',{name:de.acLatest+' · '+second.number})).toBeVisible();
    const checked=request();await confirm.click();
    const response=await checked;expect(response.status()).toBe(200);
    const third=(await response.json()).data.visit;
    expect(new Set([oldTag,second.tag,third.tag]).size).toBe(3);
    expect((await detail(page,third.orderId)).items[0]!.assetId).toBe(intake.items[0]!.assetId);
    expect((await view(page,intake.id,oldTag)).asset?.latest).toEqual(third);
    await writeFile(info.outputPath('older-tag.json'),JSON.stringify({engine:info.project.name,originalTag:oldTag,
      subsequentTags:[second.tag,third.tag],sameAsset:true,staleConfirmation:409,reviewedConfirmation:200},null,2)+'\n');
  } finally {await Promise.all([reception.close(),worker.close()]);}
});
