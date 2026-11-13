import { test, expect, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { startTestShift } from '../support/shift-browser';
import { accessFixture, accessOrigin, signIn } from '../support/access-browser';
import { post, data, registered, agree, command, tax, price, unique } from '../support/pricing-browser';
import type { PricingMutationResult } from '../../src/service-pricing/pricing-contract';
import type { QueuePage, TreatmentCommand, TreatmentFact } from '../../src/processing/queue-contract';
import { german as de } from '../../src/localization/dictionaries/german';
import { russian as ru } from '../../src/localization/dictionaries/russian';

const action=(p:Page,body:Record<string,unknown>)=>post(p,'processing','actions',body);
const queue=(p:Page,rs:string)=>post(p,'processing','queue',{query:rs}).then(r=>data<QueuePage>(r));
const card=(p:Page,lot:string)=>p.locator('[data-lot-id="'+lot+'"]');
async function open(p:Page,rs:string){
  await p.goto('/processing');
  await p.getByLabel(de.queueSearch).fill(rs);
  await p.getByLabel(de.queueSearch).press('Enter');
}
async function closeInterval(p:Page,lot:string,button:string,reason?:string){
  await card(p,lot).getByRole('button',{name:button,exact:true}).click();
  const dialog=p.getByRole('dialog');
  if(reason){
    await expect(dialog.getByRole('button',{name:de.qConfirm})).toBeDisabled();
    await dialog.getByLabel(de.workReason).fill(reason);
  }
  await dialog.getByRole('button',{name:de.qConfirm}).click();
}
test('07.3 two employees on 22 and 8 pairs: waiting and pauses never enter the individual clocks',async({page,browser},info)=>{
  test.setTimeout(70000);
  await signIn(page,'management',{navigate:false});
  const service=await data<PricingMutationResult>(await command(page,'create-service',{commandId:randomUUID(),code:'TEST_'+unique(),
    nameDe:'Lederpflege',nameRu:'Уход за кожей',direction:'care',units:['pair'],categories:[],status:'active'}),201);
  const taxRule=await tax(page),rate=await price(page,service.entityId,taxRule.receipt.entityId,{kind:'B2B'});
  const {intake}=await registered(page,'B2B',[{mode:'group',quantity:30,category:'Lederschuhe',material:'Glattleder'}]);
  await agree(page,intake,service.entityId,rate.entityId);
  const rs=intake.number!,root=(await queue(page,rs)).lots[0]!;
  await data(await action(page,{action:'split',lotId:root.id,first:22,second:8,commandId:randomUUID(),expectedVersion:0}));
  const [large,small]=(await queue(page,rs)).lots;const lineId=large!.services[0]!.lineId;
  const wa=await browser.newPage({baseURL:accessOrigin}),wb=await browser.newPage({baseURL:accessOrigin});
  try{
    await signIn(wa,'processing',{navigate:false});await signIn(wb,'processing2',{navigate:false});
    await Promise.all([startTestShift(wa),startTestShift(wb)]);
    for(const [lot,p] of [[large!,wa],[small!,wb]] as const)await data(await action(p,{action:'claim',lotId:lot.id,expectedVersion:0,commandId:randomUUID()}));
    await Promise.all([open(wa,rs),open(wb,rs),open(page,rs)]);
    expect((await queue(page,rs)).lots.map(l=>l.treatments)).toEqual([{},{}]);
    await Promise.all([card(wa,large!.id).getByRole('button',{name:de.workStart}).click(),card(wb,small!.id).getByRole('button',{name:de.workStart}).click()]);
    await expect(card(wa,large!.id).getByRole('timer')).not.toHaveText('00:00:00');
    await expect(card(wb,small!.id).getByRole('button',{name:de.workPause})).toBeVisible();
    const transfer=await action(page,{action:'transfer',lotId:large!.id,targetId:accessFixture('processing2').id,commandId:randomUUID(),expectedVersion:1,reason:'TEST Übergabe'});
    expect(transfer.status()).toBe(409);expect((await transfer.json()).error).toBe('PAUSE_REQUIRED');
    const attempts:TreatmentCommand[]=[];
    await wa.route('**/api/processing/actions',async route=>{
      const payload=route.request().postDataJSON();
      if(payload.action==='pause'){attempts.push(payload);if(attempts.length===1){expect((await route.fetch()).status()).toBe(200);await route.abort('failed');return;}}
      await route.continue();
    });
    await closeInterval(wa,large!.id,de.workPause,'Trocknen');
    await expect(wa.getByText(de.qUnknown,{exact:false})).toBeVisible();
    await wa.getByRole('button',{name:de.retry,exact:true}).click();
    await expect(card(wa,large!.id).getByRole('button',{name:de.workResume})).toBeVisible();
    expect(attempts).toHaveLength(2);expect(attempts[0]).toEqual(attempts[1]);
    const paused=(await queue(page,rs)).lots[0]!.treatments[lineId]!;
    await closeInterval(wb,small!.id,de.workPause,'Materialwechsel');
    await expect(card(wb,small!.id).getByRole('button',{name:de.workResume})).toBeVisible();
    await card(wb,small!.id).getByRole('button',{name:de.workResume}).click();
    await expect(card(wb,small!.id).getByRole('button',{name:de.workFinish})).toBeVisible();
    await expect(card(page,large!.id)).toContainText('Trocknen',{timeout:9000});
    await expect(card(page,small!.id).getByText(de.workRunning,{exact:true})).toBeVisible({timeout:9000});
    await expect(card(page,small!.id).getByRole('button',{name:de.qTransfer})).toBeDisabled();
    await expect(card(page,large!.id).getByRole('button',{name:de.qTransfer})).toBeEnabled();
    const cast=page.getByTestId('batch-cast'),facets=cast.locator('.atelier-glass[data-visible=true] .atelier-object');
    await expect(facets.locator('[data-facet-state=paused]')).toHaveCount(22);
    await expect(facets.locator('[data-facet-state=running]')).toHaveCount(8);
    await cast.locator('.atelier-lots button').filter({hasText: /8 Paar/}).click();
    await expect(facets.locator('[data-dim=true]')).toHaveCount(22);
    await expect(cast.getByRole('link',{name:de.atelierToCard})).toHaveAttribute('href','#queue-lot-'+small!.id);
    await page.screenshot({path:info.outputPath('active-paused-de.png'),fullPage:true,animations:'disabled'});
    await page.getByRole('button',{name:de.russianLanguage,exact:true}).click();
    await expect(card(page,large!.id).getByText(ru.workPaused,{exact:true})).toBeVisible();
    await page.emulateMedia({reducedMotion:'reduce'});
    expect(await card(page,small!.id).locator('.work-state i').evaluate(el=>getComputedStyle(el).animationName)).toBe('none');
    await page.screenshot({path:info.outputPath('active-paused-ru.png'),fullPage:true,animations:'disabled'});
    await cast.getByRole('button',{name:ru.atelierRhythm}).click();
    await expect(page.getByTestId('batch-rhythm').getByRole('listitem')).toHaveCount(2);
    await expect(page.getByTestId('batch-rhythm')).toContainText('TEST processing2');
    await page.getByTestId('batch-rhythm').screenshot({path:info.outputPath('rhythm-ru.png')});
    await wa.getByTestId('batch-cast').getByRole('button',{name:de.atelierRhythm}).click();
    await expect(wa.getByTestId('batch-rhythm').getByRole('listitem')).toHaveCount(1);
    await expect(wa.getByTestId('batch-rhythm').locator('li strong')).toHaveText(['TEST processing']);
    expect((await queue(page,rs)).lots[0]!.treatments[lineId]).toEqual(paused);
    await wa.reload();await card(wa,large!.id).getByRole('button',{name:de.workResume}).click();
    await expect(card(wa,large!.id).getByRole('button',{name:de.workFinish})).toBeVisible();
    await Promise.all([closeInterval(wa,large!.id,de.workFinish),closeInterval(wb,small!.id,de.workFinish)]);
    const final=await queue(page,rs);
    const report=[];
    for(const lot of final.lots){
      const treatment=lot.treatments[lineId]!,facts=(await data<TreatmentFact[]>(await action(page,{action:'work-history',lotId:lot.id,lineId}))).reverse();
      const assignment=await data<{events:{at:number}[]}>(await action(page,{action:'history',lotId:lot.id}));
      expect(facts.map(f=>f.action)).toEqual(['start','pause','resume','finish']);
      const [start,pause,resume,finish]=facts;
      const activeMs=(pause!.at-start!.at)+(finish!.at-resume!.at);
      const pauseMs=resume!.at-pause!.at,waitMs=start!.at-assignment.events[0]!.at;
      expect(waitMs).toBeGreaterThan(0);expect(pauseMs).toBeGreaterThan(0);
      expect(finish!.at-assignment.events[0]!.at).toBe(waitMs+pauseMs+activeMs);
      expect(treatment).toMatchObject({state:'finished',workers:[{name:lot.assignee,activeSince:null,closedMs:activeMs}]});
      expect(facts.every(f=>f.performer===lot.assignee&&f.quantity===lot.quantity)).toBe(true);
      report.push({pairs:lot.quantity,activeMs,waitMs,pauseMs,worker:lot.assignee});
    }
    await writeFile(info.outputPath('accounting.json'),JSON.stringify(report,null,2)+'\n');
    expect((await action(wa,{action:'work-history',lotId:small!.id,lineId})).status()).toBe(409);
    await card(wa,large!.id).getByRole('button',{name:de.workHistory}).click();
    await expect(wa.getByRole('dialog')).toContainText('Trocknen');
    const progress=await data(await action(page,{action:'progress',orderId:intake.id}));
    expect(progress).toMatchObject({pairs:30,lots:2,work:{finished:2,required:2,running:0,paused:0}});
  }finally{await Promise.all([wa.close(),wb.close()]);}
});
