import {expect,test,type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import type {DaySummary} from '../../src/day-summary/contract';
import type {OrderProcessingSummary} from '../../src/processing/queue-contract';
import {accessOrigin,sessionState,signIn} from '../support/access-browser';
import {makeDayBatch,returnReason} from '../support/day-summary-scenario';
import {verifyDialGeometry} from '../support/day-summary-geometry';
import {act,readBoard} from '../support/pickup-browser';
import {data,registered} from '../support/pricing-browser';
import {clock,today} from '../support/shift-browser';
import { checkBothThemes } from '../support/theme-check';

async function report(page:Page){
  const state=await sessionState(page.request);
  return page.request.post(accessOrigin+'/api/day-summary',{
    headers:{Origin:accessOrigin,'X-CSRF-Token':state.session?.csrfToken??state.loginCsrfToken},
    data:{action:'view'}
  });
}

async function closeShift(page:Page){
  const shift=await today(page);
  await data(await clock(page,{action:'end',expectedVersion:shift.version,commandId:randomUUID()}));
}

test('F24 traces a live 22/8 batch from the animated daily overview to the ledger and repeat inspection',async({page,browser},info)=>{
  test.setTimeout(150000);
  const reception=await browser.newPage({baseURL:accessOrigin});
  const a=await browser.newPage({baseURL:accessOrigin}),b=await browser.newPage({baseURL:accessOrigin});
  const board=page.getByTestId('day-summary'),ring=board.getByTestId('day-ring');
  const shifts=board.getByTestId('day-shifts'),details=board.getByTestId('day-details');
  const segment=(name:'ready'|'rework'|'review')=>board.getByTestId('day-state-'+name);
  async function refresh(){
    await page.bringToFront();
    await board.getByTestId('day-refresh').click();
  }
  async function counts(ready:number,rework:number,review:number){
    await expect(segment('ready')).toHaveAttribute('data-quantity',String(ready));
    await expect(segment('rework')).toHaveAttribute('data-quantity',String(rework));
    await expect(segment('review')).toHaveAttribute('data-quantity',String(review));
  }
  try{
    await signIn(page,'management');
    await expect(board).toBeVisible();
    await counts(0,0,0);
    await signIn(reception,'reception',{navigate:false});
    const first=await signIn(a,'processing',{navigate:false}),second=await signIn(b,'processing2',{navigate:false});
    for(const role of [reception,a])expect((await report(role)).status()).toBe(403);
    await a.goto('/operations');
    await expect(a.getByTestId('app-shell')).toBeVisible();
    await expect(a.getByTestId('day-summary')).toHaveCount(0);

    const {intake}=await registered(reception,'B2B',[
      {mode:'group',quantity:30,category:'Sneaker',dueDate:'2021-04-23'}
    ]);
    const arrived=await data<DaySummary>(await report(page));
    expect(arrived.lots).toHaveLength(1);
    expect(arrived.lots[0]).toMatchObject({orderId:intake.id,stage:'intake',quantity:30,unit:'pair',overdue:true});
    await refresh();
    await expect(board.getByTestId('day-state-intake')).toHaveAttribute('data-quantity','30');
    await counts(0,0,0);
    const batch=await makeDayBatch(page,intake,a,b);
    const progress=()=>act(reception,{action:'progress',orderId:batch.id}).then(r=>data<OrderProcessingSummary>(r));
    const before=await progress();
    expect(before).toMatchObject({pairs:30,quality:{ready:{pairs:22},rework:{pairs:8},review:{pairs:0}}});
    const snapshot=await data<DaySummary>(await report(page));
    expect(snapshot.lots.map(l=>l.quantity).sort((x,y)=>x-y)).toEqual([8,22]);
    expect(snapshot.lots.find(l=>l.id===batch.small.id)).toMatchObject({
      orderId:batch.id,stage:'rework',assignee:second.employee.displayName,reason:returnReason,overdue:true,services:[{nameDe:'Schutz',nameRu:'Защита'}]
    });
    expect(snapshot.openShifts.map(s=>s.name).sort()).toEqual([first.employee.displayName,second.employee.displayName].sort());
    await refresh();
    await counts(22,8,0);
    await expect(board.getByTestId('day-state-intake')).toHaveAttribute('data-quantity','0');
    await segment('rework').focus();
    await page.keyboard.press('Enter');
    await expect(details).toContainText(returnReason);
    await expect(details).toContainText(second.employee.displayName);
    await expect(details).toContainText('Schutz');
    await expect(details).not.toContainText('Reinigung');
    const source=details.locator('a[href^="/orders/'+batch.id+'"]');
    await expect(source).toBeVisible();
    await source.click();
    await expect(page).toHaveURL(new RegExp('/orders/'+batch.id+'(?:#.*)?$'));
    await expect(page.getByRole('heading',{name:batch.number,exact:true})).toBeVisible();
    await page.goto('/operations');
    await page.getByRole('button',{name:'Русский',exact:true}).click();
    await page.setViewportSize({width:1440,height:1000});
    await counts(22,8,0);
    await segment('rework').click();
    await expect(details).toContainText('Защита');
    await expect(shifts).toContainText(first.employee.displayName);
    await expect(shifts).toContainText(second.employee.displayName);
    const splitGeometry=await verifyDialGeometry(board,8,22);
    await expect(board.locator('rs-readout[rolling]')).toHaveCount(0);
    await board.screenshot({path:info.outputPath('desktop-22-8-ru.png')});
    await checkBothThemes(page,info,'f57-day-summary');

    await page.emulateMedia({reducedMotion:'reduce'});
    await page.setViewportSize({width:390,height:844});
    await expect(ring).toBeVisible();
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    await ring.scrollIntoViewIfNeeded();
    // Sample configured durations too; a slow animation that merely finishes on
    // a later poll must not pass the reduced-motion check.
    const reducedDurations=await ring.locator('.day-arc,.day-wedge').evaluateAll(nodes=>nodes.flatMap(node=>
      getComputedStyle(node).transitionDuration.split(',').map(duration=>{
        const value=duration.trim();
        return parseFloat(value)*(value.endsWith('ms')?1:1000);
      })
    ));
    expect(reducedDurations.length).toBeGreaterThan(0);
    expect(Math.max(...reducedDurations)).toBeLessThanOrEqual(1);
    await expect.poll(()=>ring.evaluate(el=>el.getAnimations({subtree:true}).filter(a=>a.playState==='running').length)).toBe(0);
    await page.screenshot({path:info.outputPath('mobile-22-8.png')});

    await batch.startRedo();
    const started=await data<DaySummary>(await report(page));
    expect(started.openShifts.find(s=>s.name===second.employee.displayName)?.activeOrder?.id).toBe(batch.id);
    await batch.finishRedo();
    await batch.quality('qc-submit');
    await refresh();
    await counts(22,0,8);
    await expect.poll(()=>ring.evaluate(el=>el.getAnimations({subtree:true}).filter(a=>a.playState==='running').length)).toBe(0);
    await page.setViewportSize({width:1440,height:1000});
    await page.emulateMedia({reducedMotion:'no-preference'});

    // Observe real rendered transitions after the source data changes.
    await ring.evaluate(el=>{
      el.setAttribute('data-test-motion','0');
      el.addEventListener('transitionrun',event=>{
        if((event as TransitionEvent).propertyName==='transform')el.setAttribute('data-test-motion','1');
      });
    });
    await batch.quality('qc-pass');
    await closeShift(b);await closeShift(a);
    await refresh();
    await counts(30,0,0);
    await expect(ring).toHaveAttribute('data-test-motion','1');
    await expect(shifts).not.toContainText(second.employee.displayName);
    const finished=await data<DaySummary>(await report(page));
    expect(finished.openShifts).toEqual([]);
    expect(finished.lots.every(l=>l.stage==='ready'&&l.reason===null)).toBe(true);
    expect((await today(a)).state).toBe('off');expect((await today(b)).state).toBe('off');
    const complete=await progress();
    expect(complete).toMatchObject({quality:{ready:{pairs:30},rework:{pairs:0},review:{pairs:0}}});
    await segment('ready').click();
    await expect(details.getByRole('listitem')).toHaveCount(2);
    await expect(details).not.toContainText(returnReason);
    const completeGeometry=await verifyDialGeometry(board,0,30);
    await expect(board.locator('rs-readout[rolling]')).toHaveCount(0);
    await board.screenshot({path:info.outputPath('desktop-30-ready.png')});

    const issued=(await readBoard(reception,batch.id)).lots.find(l=>l.quantity===22)!;
    await data(await act(reception,{action:'pickup-issue',orderId:batch.id,tag:issued.tag,expectedVersion:issued.placementVersion,
      qualityVersion:issued.qualityVersion,verified:true,recipient:'TEST Verein',commandId:randomUUID()}));
    await refresh();await counts(8,0,0);
    const final=await data<DaySummary>(await report(page));
    expect(final.issuedToday).toEqual({pair:22,piece:0});
    expect(final.lots.map(l=>l.id)).toEqual([batch.small.id]);
    await writeFile(info.outputPath('verification.json'),JSON.stringify({
      engine:info.project.name,version:browser.version(),order:batch.number,registeredPairs:arrived.lots[0]!.quantity,returned:before.quality,ready:complete.quality,
      firstOpenShifts:snapshot.openShifts.length,lastOpenShifts:finished.openShifts.length,issuedToday:final.issuedToday,
      remaining:final.lots[0]!.quantity,keyboardDrilldown:true,reducedMotion:true,transitionObserved:true,mobileWidth:390,accessChecked:true,geometry:[splitGeometry,completeGeometry]
    },null,2));
  }finally{await Promise.all([a.close(),b.close(),reception.close()]);}
});
