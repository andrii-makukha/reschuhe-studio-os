import {expect,test,type Page} from '@playwright/test';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import type {DaySummary} from '../../src/day-summary/contract';
import {planText} from '../../src/day-summary/shift-plan-text';
import {accessOrigin,sessionState,signIn} from '../support/access-browser';
import {data} from '../support/pricing-browser';
import {act} from '../support/pickup-browser';
import {clock,today} from '../support/shift-browser';
import {makeShiftPlan,shiftPlanClock} from '../support/shift-plan-scenario';
import { checkBothThemes } from '../support/theme-check';

async function requestPlan(page:Page){
  const state=await sessionState(page.request);
  return page.request.post(accessOrigin+'/api/day-summary',{
    headers:{Origin:accessOrigin,'X-CSRF-Token':state.session?.csrfToken??state.loginCsrfToken},data:{action:'view'}
  });
}

async function changeShift(page:Page,action:'break'|'resume'|'end'){
  await data(await clock(page,{action,expectedVersion:(await today(page)).version,commandId:randomUUID()}));
}

test('F37 forecasts an express shortfall during a live shift and shows staff and usable drying capacity',async({page,browser},info)=>{
  test.setTimeout(150000);
  const a=await browser.newPage({baseURL:accessOrigin}),b=await browser.newPage({baseURL:accessOrigin});
  const reception=await browser.newPage({baseURL:accessOrigin});
  const time=shiftPlanClock([page,a,b,reception]);
  const plan=page.getByTestId('shift-plan'),timeline=plan.getByTestId('plan-timeline');
  const detail=plan.getByTestId('plan-detail'),dryer=plan.getByTestId('plan-dryer');
  const worker=(id:string)=>plan.getByTestId('plan-worker').and(page.locator('[data-worker-id="'+id+'"]'));
  const select=(number:string)=>plan.getByTestId('plan-order').filter({hasText:number});
  const fetchPlan=async()=>(await data<DaySummary>(await requestPlan(page))).shiftPlan;
  const refresh=async()=>{
    await page.bringToFront();
    const read=page.waitForResponse(r=>r.url().endsWith('/api/day-summary')&&r.request().method()==='POST');
    await page.getByTestId('day-refresh').click();
    expect((await read).ok()).toBe(true);
  };
  async function settledBudget(needed:number,reserved:number) {
    await expect(plan.locator('rs-readout[rolling]')).toHaveCount(0);
    const numbers=detail.locator('.sp-budget rs-readout');
    await expect(numbers).toHaveText([String(needed),String(reserved)]);
    expect(await numbers.evaluateAll(nodes=>nodes.every(node=>{
      const exact=node.shadowRoot?.querySelector('.exact');
      return exact && getComputedStyle(exact).opacity==='1';
    }))).toBe(true);
  }
  async function capacity(occupied:number,free:number,bookable:number) {
    await expect(dryer).toHaveAttribute('data-capacity','12');
    await expect(dryer).toHaveAttribute('data-occupied',String(occupied));
    await expect(dryer).toHaveAttribute('data-free',String(free));
    await expect(dryer).toHaveAttribute('data-bookable',String(bookable));
    const bays=dryer.getByTestId('plan-bay');
    await expect(bays).toHaveCount(12);
    await expect(bays.and(page.locator('[data-occupied="true"]'))).toHaveCount(occupied);
    await expect(bays.and(page.locator('[data-occupied="false"]'))).toHaveCount(free);
  }
  try{
    await time.set('09:19');
    await signIn(page,'management',{navigate:false});
    await signIn(reception,'reception',{navigate:false});
    const first=(await signIn(a,'processing',{navigate:false})).employee;
    const second=(await signIn(b,'processing2',{navigate:false})).employee;
    for(const restricted of [reception,a]){
      const denied=await requestPlan(restricted);
      expect(denied.status()).toBe(403);
      expect(await denied.text()).not.toMatch(/"shiftPlan"|Bieffe Dry Box/);
      await restricted.goto('/operations');
      await expect(restricted.getByTestId('app-shell')).toBeVisible();
      await expect(restricted.getByTestId('plan-open')).toHaveCount(0);
    }
    const batch=await makeShiftPlan(page,a,b,time.day);
    const initial=await fetchPlan();
    expect(initial.orders.find(order=>order.orderId===batch.risk.id)).toMatchObject({risk:'scheduled',neededMinutes:120,bookedMinutes:120});
    expect(initial.dryBox).toMatchObject({capacity:12,occupied:0,free:12,bookable:12});
    await time.set('09:20');
    await batch.cycle('dry-start',0);
    await batch.work('start',0);
    await time.set('09:22');
    const beforeCleaning=await today(b);
    await data(await clock(b,{action:'general',category:'cleaning',expectedVersion:beforeCleaning.general.version,
      shiftVersion:beforeCleaning.version,commandId:randomUUID()}));
    const cleaning=await fetchPlan();
    expect(cleaning.workers.find(worker=>worker.id===second.id)?.status).toBe('general');
    expect(cleaning.orders.find(order=>order.orderId===batch.risk.id)?.candidateIds).toEqual([]);
    await time.set('09:30');
    await changeShift(b,'break');
    await time.set('09:40');
    if(!(await sessionState(b.request)).session) await signIn(b,'processing2',{navigate:false});
    await changeShift(b,'resume');
    await time.set('10:07');
    // The normal inactivity timeout elapsed during the drill. Renew the same named accounts.
    for (const [actor,role] of [[page,'management'],[a,'processing'],[b,'processing2']] as const) {
      if(!(await sessionState(actor.request)).session) await signIn(actor,role,{navigate:false});
    }
    const observed=await fetchPlan();
    const risk=observed.orders.find(order=>order.orderId===batch.risk.id)!;
    expect(risk).toMatchObject({risk:'atRisk',reason:'shortfall',neededMinutes:120,bookedMinutes:113,
      dueDate:time.day,candidateIds:[second.id]});
    const fits=observed.orders.find(order=>order.orderId===batch.fits.id)!;
    expect(fits).toMatchObject({risk:'scheduled',neededMinutes:15,bookedMinutes:15});
    expect(observed.orders.find(order=>order.orderId===batch.active.id)?.risk).toBe('unknown');
    expect(observed.workers.find(row=>row.id===first.id)).toMatchObject({status:'order'});
    expect(observed.workers.find(row=>row.id===second.id)).toMatchObject({status:'available'});
    expect(observed.dryBox).toMatchObject({occupied:8,free:4,bookable:0,orderNumber:batch.dry.number});
    await page.setViewportSize({width:1440,height:1000});
    await page.bringToFront();await page.goto('/operations');
    const open=page.getByTestId('plan-open');
    await expect(open).toBeVisible();
    // Start sampling before opening. Recurring frames measure a rendered scale in flight.
    const samples=page.evaluate(()=>new Promise<number[]>(resolve=>{
      const scales:number[]=[];let frames=0;
      function sample(){
        const bar=document.querySelector('.sp-interval-fill');
        if(bar){const matrix=getComputedStyle(bar).transform;scales.push(matrix==='none'?1:new DOMMatrixReadOnly(matrix).a);}
        if(++frames<72)requestAnimationFrame(sample);else resolve(scales);
      }
      requestAnimationFrame(sample);
    }));
    await open.focus();
    await page.keyboard.press('Enter');
    await expect(timeline).toBeVisible();
    await expect(plan.getByTestId('plan-now')).toBeVisible();
    const motion=await samples;
    expect(motion.some(scale=>scale>0.001&&scale<0.999)).toBe(true);
    expect(new Set(motion.map(scale=>scale.toFixed(3))).size).toBeGreaterThan(2);
    await capacity(8,4,0);
    await expect(dryer).toContainText(batch.dry.number);
    await select(batch.fits.number).focus();await page.keyboard.press('Enter');
    await expect(detail).toHaveAttribute('data-risk','scheduled');
    await select(batch.active.number).click();await expect(detail).toHaveAttribute('data-risk','unknown');
    await select(batch.risk.number).focus();await page.keyboard.press('Enter');
    await expect(detail).toHaveAttribute('data-risk','atRisk');
    await expect(detail).toHaveAttribute('data-reason','shortfall');
    await expect(detail).toContainText(second.displayName);
    await expect(worker(second.id)).toHaveAttribute('data-candidate','true');
    await expect(worker(first.id)).toHaveAttribute('data-status','order');
    await expect(worker(first.id)).toHaveAttribute('data-candidate','false');
    await expect(detail.locator('time')).toHaveAttribute('datetime',time.day);
    await expect(detail.locator('.sp-budget dd').nth(0)).toContainText('120');
    await expect(detail.locator('.sp-budget dd').nth(1)).toContainText('113');
    const marker=await timeline.locator('.sp-now').boundingBox();
    const reservedBar=await timeline.locator('.sp-interval[data-kind="booking"][data-selected="true"]').boundingBox();
    expect(marker).not.toBeNull();expect(reservedBar).not.toBeNull();
    expect(marker!.x).toBeGreaterThan(reservedBar!.x);
    expect(marker!.x).toBeLessThan(reservedBar!.x+reservedBar!.width);
    const deText=(await detail.innerText()).trim();
    await settledBudget(120,113);
    await page.screenshot({path:info.outputPath('shift-desktop-de.png'),fullPage:true});
    await checkBothThemes(page,info,'f57-shift-plan');
    await page.getByRole('button',{name:'Русский',exact:true}).click();
    await expect(plan).toBeVisible();
    await expect(detail).toContainText(batch.risk.number);
    await expect(detail).toContainText(planText.ru.reasons.shortfall);
    const ruText=(await detail.innerText()).trim();
    expect(ruText).toMatch(/[А-Яа-яЁё]/);
    expect(ruText).not.toBe(deText);
    await settledBudget(120,113);
    await page.screenshot({path:info.outputPath('shift-desktop-ru.png'),fullPage:true});

    if(process.env.RS_SHIFT_FRAMES==='1'){
      await page.getByTestId('plan-close').click();
      await page.screencast.start({path:info.outputPath('shift-preview-ru.webm'),size:{width:1440,height:1000},fps:30});
      try{
        await open.click();
        await expect(detail).toBeVisible();
        const settle=()=>plan.evaluate(async el=>{
          await Promise.allSettled(el.getAnimations({subtree:true})
            .filter(a=>a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished));
        });
        await settle();await settledBudget(120,113);
        await select(batch.fits.number).click();await settle();await settledBudget(15,15);
        await select(batch.risk.number).click();await settle();await settledBudget(120,113);
      }finally{await page.screencast.stop();}
    }
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.setViewportSize({width:390,height:844});
    await page.getByTestId('plan-close').click();
    await open.click();
    await expect(timeline).toBeVisible();
    const fills=timeline.locator('.sp-interval-fill');
    expect(await fills.count()).toBeGreaterThan(0);
    const reduce=await fills.evaluateAll(elements=>elements.map(el=>{
      const css=getComputedStyle(el);
      const times=(durations:string)=>durations.split(',').map(value=>parseFloat(value)*(value.trim().endsWith('ms')?1:1000));
      return Math.max(...times(css.animationDuration),...times(css.transitionDuration));
    }));
    expect(Math.max(...reduce)).toBeLessThanOrEqual(1);
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    const bayRects=await dryer.getByTestId('plan-bay').evaluateAll(nodes=>nodes.map(node=>{const r=node.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height};}));
    expect(bayRects.every(r=>r.w>=3&&r.h>=3&&r.x>=0&&r.x+r.w<=391)).toBe(true);
    expect(new Set(bayRects.map(r=>r.x+','+r.y)).size).toBe(12);
    await select(batch.risk.number).click();await expect(detail).toContainText(second.displayName);
    await settledBudget(120,113);
    // Capture the whole page from its top so a browser cannot paint a fixed offscreen skip link at the scroll offset.
    await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
    await expect.poll(()=>page.evaluate(()=>window.scrollY)).toBe(0);
    const skip=page.locator('.skip-link');
    expect(await skip.evaluate(element=>element!==document.activeElement && element.getBoundingClientRect().bottom<=0)).toBe(true);
    await page.screenshot({path:info.outputPath('shift-mobile-ru.png'),fullPage:true});

    await time.set('10:08');
    await changeShift(b,'break');
    await refresh();
    await expect(worker(second.id)).toHaveAttribute('data-status','onBreak');
    await expect(worker(second.id)).toHaveAttribute('data-candidate','false');
    const paused=await fetchPlan();
    expect(paused.orders.find(order=>order.orderId===batch.risk.id)?.candidateIds).toEqual([]);
    expect(paused.dryBox).toMatchObject({occupied:8,free:4,bookable:0});
    await time.set('10:09');
    await changeShift(b,'resume');
    await refresh();await expect(worker(second.id)).toHaveAttribute('data-candidate','true');
    // Follow the recommendation through the real processing workflow on the worker session.
    await data(await act(b,{action:'claim',lotId:batch.risk.lot.id,expectedVersion:0,commandId:randomUUID()}));
    const secondLoad=await act(b,{action:'dry-start',lotId:batch.risk.lot.id,placeId:batch.placeId,assignmentVersion:1,expectedVersion:0,commandId:randomUUID()});
    expect(secondLoad.status()).toBe(409);expect((await secondLoad.json()).error).toBe('DRY_PLACE_BUSY');
    await batch.cycle('dry-end',1);
    await refresh();await capacity(0,12,12);
    await time.set('10:10');
    await batch.work('finish',1);
    const released=await fetchPlan();
    expect(released.dryBox).toMatchObject({occupied:0,free:12,bookable:12});
    await time.set('10:11');
    await changeShift(b,'end');
    await refresh();
    await expect(worker(second.id)).toHaveCount(0);
    const closed=await fetchPlan();
    expect(closed.orders.find(order=>order.orderId===batch.risk.id)?.candidateIds).not.toContain(second.id);
    const spanKinds=[...new Set(released.workers.flatMap(row=>row.spans.map(span=>span.kind)))];
    expect(spanKinds).toEqual(expect.arrayContaining(['shift','work','booking','break','general']));
    const source=detail.getByRole('link',{name:planText.ru.openOrder});
    await expect(source).toHaveAttribute('href','/orders/'+batch.risk.id);
    await source.click();
    await expect(page).toHaveURL(new RegExp('/orders/'+batch.risk.id+'(?:#.*)?$'));
    await expect(page.getByRole('heading',{name:batch.risk.number,exact:true})).toBeVisible();
    await page.goto('/operations');
    // A click before hydration is lost (seen in WebKit, F72 and F78 verify); click again until the plan is open.
    await expect(async()=>{
      await page.getByTestId('plan-open').click();
      await expect(page.getByTestId('plan-open')).toHaveAttribute('aria-pressed','true',{timeout:1_000});
    }).toPass({timeout:15_000});
    await expect(select(batch.risk.number)).toBeVisible();
    await writeFile(info.outputPath('verification.json'),JSON.stringify({
      engine:info.project.name,version:browser.version(),day:time.day,observedLocalTime:'10:07',risk,
      withinReservation:fits,unknownOrder:batch.active.number,workers:observed.workers.map(({name,status})=>({name,status})),
      dryBox:{initial:initial.dryBox,during:observed.dryBox,after:released.dryBox},
      selectedWorkerClaimed:true,concurrentLoadBlocked:'DRY_PLACE_BUSY',nowInsideReservedBar:true,noCandidateOnBreak:true,afterClosedShift:closed.workers.map(row=>row.name),spanKinds,
      settledVisibleBudget:[120,113],drillDownOrder:batch.risk.number,keyboard:true,localized:['de','ru'],mobileViewport:390,distinctVisibleBays:12,
      renderedScaleSamples:[...new Set(motion.map(value=>Number(value.toFixed(3))))],reducedMotionMaxMs:Math.max(...reduce),
      accessDenied:['reception','processing']
    },null,2)+'\n');
  }finally{await Promise.all([reception.close(),a.close(),b.close()]);}
});
