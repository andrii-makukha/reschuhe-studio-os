import {test,expect,type Page} from '@playwright/test';
import {writeFile} from 'node:fs/promises';
import type {MarginReturns,ServiceMarginReport} from '../../src/reports/service-margin-contract';
import {accessOrigin,sessionState,signIn} from '../support/access-browser';
import {data} from '../support/pricing-browser';
import {twoMarginWeeks} from '../support/service-margin-scenario';
import { checkBothThemes } from '../support/theme-check';

async function marginAction(page:Page,input:Record<string,string>={action:'compare'}) {
  const state=await sessionState(page.request);
  return page.request.post(accessOrigin+'/api/service-margin',{
    headers:{Origin:accessOrigin,'X-CSRF-Token':state.session?.csrfToken??state.loginCsrfToken},
    data:input,
  });
}

test('two completed weeks reconcile service margins and the source order separates redo labor and materials',async({page,browser},info)=>{
  test.setTimeout(145000);
  const worker=await browser.newPage({baseURL:accessOrigin});
  const reception=await browser.newPage({baseURL:accessOrigin});
  const admin=await browser.newPage({baseURL:accessOrigin});
  const board=page.getByTestId('margin-board');
  const service=(id:string)=>board.locator('[data-testid="margin-service"][data-service-id="'+id+'"]');
  const order=(id:string)=>board.locator('[data-testid="margin-order"][data-order-id="'+id+'"]');
  const detail=board.getByTestId('margin-order-detail');
  const open=page.getByTestId('margin-open');
  async function settle() {
    await board.evaluate(async el=>{
      await Promise.allSettled(el.getAnimations({subtree:true}).filter(a=>a.effect?.getTiming().iterations!==Infinity).map(a=>a.finished));
    });
    await expect.poll(()=>board.locator('rs-readout[rolling]').count()).toBe(0);
  }
  try{
    const f=await twoMarginWeeks(page,worker);
    const read=await data<ServiceMarginReport>(await marginAction(page));
    expect(read.previousWeek.from).toBe(f.first);expect(read.currentWeek.from).toBe(f.second);
    const protect=read.services.find(s=>s.serviceId===f.protection.id)!;
    const care=read.services.find(s=>s.serviceId===f.care.id)!;
    const unknown=read.services.find(s=>s.serviceId===f.special.id)!;
    expect(protect.previous).toMatchObject({netCents:2000,initialCents:420,marginCents:1580,reworkLaborCents:0,reworkMaterialCents:0});
    expect(protect.current).toMatchObject({netCents:2000,initialCents:420,marginCents:1160,reworkLaborCents:400,reworkMaterialCents:20});
    expect(protect.previous.rate).toBeCloseTo(.79);expect(protect.current.rate).toBeCloseTo(.58);
    expect(care.previous).toMatchObject({netCents:3000,initialCents:820,marginCents:2180});
    expect(care.current).toMatchObject({netCents:3000,initialCents:420,marginCents:2580,reworkLaborCents:0,reworkMaterialCents:0});
    expect(unknown.previous).toMatchObject({netCents:1000,marginCents:null,incompleteOrders:1});
    expect(unknown.current.orderCount).toBe(0);
    expect(read.services.flatMap(s=>s.orders.map(o=>o.orderId))).not.toContain(f.open.id);
    expect(read.current).toMatchObject({orderCount:1,netCents:5000,marginCents:3740});
    expect(read.current.rate).toBeCloseTo(0.748);
    const costLine=f.cost.lines.find(l=>l.rework)!;
    expect(protect.orders.find(o=>o.orderId===f.later.id)).toMatchObject({period:'current',marginCents:1160,
      reworkLaborCents:costLine.laborCents,reworkMaterialCents:costLine.materialCents});
    const returnInput={action:'returns',orderId:f.later.id,serviceId:f.protection.id};
    const {returns}=await data<MarginReturns>(await marginAction(page,returnInput));
    expect(returns).toHaveLength(1);
    expect(returns[0]).toMatchObject({reason:'Schutz ungleichmäßig',instruction:'Schutz erneuern',work:[{workMs:600000}],
      materials:[{hundredthsMl:1000,nameDe:'Pflegemittel'}]});
    expect((await data<MarginReturns>(await marginAction(page,{...returnInput,serviceId:f.care.id}))).returns).toEqual([]);
    await signIn(reception,'reception',{navigate:false});
    await signIn(admin,'admin',{navigate:false});
    for(const p of [worker,reception,admin]){
      for(const input of [{action:'compare'} as const,returnInput]){
        const response=await marginAction(p,input);
        expect(response.status()).toBe(403);
        expect(await response.text()).not.toMatch(/marginCents|Schutz ungleichmäßig/);
      }
      await p.goto('/operations');await expect(p.getByTestId('app-shell')).toBeVisible();
      await expect(p.getByTestId('margin-open')).toHaveCount(0);
    }
    await page.bringToFront();
    await page.setViewportSize({width:1440,height:1000});
    await page.goto('/operations');
    await expect(open).toBeVisible();
    // Observe the rendered chart on entry so a static graph cannot pass the motion check.
    const motion=page.evaluate(()=>new Promise<number[]>(resolve=>{
      const values:number[]=[];let frames=0;
      function measure(){
        const el=document.querySelector('.mg-bar-fill');if(el){
          const transform=getComputedStyle(el).transform;values.push(transform==='none'?1:new DOMMatrixReadOnly(transform).a);
        }
        if(++frames<70)requestAnimationFrame(measure);else resolve(values);
      }requestAnimationFrame(measure);
    }));
    await open.focus();await page.keyboard.press('Enter');
    await expect(board.getByTestId('margin-chart')).toBeVisible();
    const scales=await motion;
    expect(scales.some(n=>n>0.001&&n<0.999)).toBe(true);
    await expect(service(f.protection.id)).toHaveAttribute('data-direction','down');
    await expect(service(f.care.id)).toHaveAttribute('data-direction','up');
    await expect(service(f.special.id)).toHaveAttribute('data-direction','unknown');
    await expect(service(f.protection.id)).toContainText('−21');
    await expect(service(f.care.id)).toContainText('+13,33');
    await service(f.protection.id).focus();await page.keyboard.press('Enter');
    await order(f.later.id).focus();await page.keyboard.press('Enter');
    await expect(detail).toContainText(f.later.number);
    const source=detail.getByTestId('margin-returns');
    await expect(source).toContainText('Schutz ungleichmäßig');await expect(source).toContainText('Schutz erneuern');
    await expect(source).toContainText('Pflegemittel');
    await expect(board.getByTestId('margin-redo-labor')).toContainText('4,00');
    await expect(board.getByTestId('margin-redo-material')).toContainText('0,20');
    const target='/orders/'+f.later.id+'?marginService='+f.protection.id+'#order-cost-breakdown';
    await expect(board.getByTestId('margin-open-order')).toHaveAttribute('href',target);
    await settle();
    await page.screenshot({path:info.outputPath('margin-desktop-de.png'),fullPage:true});
    await checkBothThemes(page,info,'f57-margin');
    await page.getByRole('button',{name:'Русский',exact:true}).click();
    await expect(service(f.protection.id)).toContainText('Защита');await expect(detail).toContainText(f.later.number);
    await settle();
    await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
    await page.screenshot({path:info.outputPath('margin-desktop-ru.png'),fullPage:true});

    await board.getByTestId('margin-metric-eur').click();
    await expect(service(f.protection.id)).toContainText('4,20');
    await expect(service(f.care.id)).toContainText('4,00');
    await board.getByTestId('margin-metric-rate').click();
    if(process.env.RS_MARGIN_FRAMES==='1'){
      await page.screencast.start({path:info.outputPath('margin-preview-ru.webm'),size:{width:1440,height:1000},fps:30});
      try{
        await service(f.care.id).click();await settle();
        await board.getByTestId('margin-metric-eur').click();await settle();
        await service(f.protection.id).click();await order(f.later.id).click();await settle();
        await board.getByTestId('margin-metric-rate').click();await settle();
      }finally{await page.screencast.stop();}
    }

    // Change the earlier completed week independently. No prior sales is an absent comparison.
    const prior=new Date(Date.parse(f.first+'T12:00:00Z')-7*86_400_000).toISOString().slice(0,10);
    await board.getByTestId('margin-week-a').fill(prior);
    await board.getByTestId('margin-apply').click();
    await expect(service(f.protection.id)).toHaveAttribute('data-direction','unknown');
    await board.getByTestId('margin-week-a').fill(f.first);
    await board.getByTestId('margin-channel').selectOption('private');
    await board.getByTestId('margin-apply').click();
    await expect(board.getByTestId('margin-empty')).toBeVisible();
    await board.getByTestId('margin-channel').selectOption('club');
    await board.getByTestId('margin-apply').click();
    await expect(service(f.protection.id)).toHaveAttribute('data-direction','down');

    await page.setViewportSize({width:390,height:844});await page.emulateMedia({reducedMotion:'reduce'});
    await service(f.protection.id).click();await order(f.later.id).click();
    await settle();
    const durations=await board.locator('.mg-bar-fill').evaluateAll(bars=>bars.map(el=>{
      const css=getComputedStyle(el);
      return Math.max(...[css.animationDuration,css.transitionDuration].flatMap(text=>text.split(',').map(s=>parseFloat(s)*(s.trim().endsWith('ms')?1:1000))));
    }));
    expect(durations.length).toBeGreaterThan(0);expect(Math.max(...durations)).toBeLessThanOrEqual(1);
    await expect.poll(()=>page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);
    await page.evaluate(()=>window.scrollTo({top:0,behavior:'instant'}));
    await page.screenshot({path:info.outputPath('margin-mobile-ru.png'),fullPage:true});
    await board.getByTestId('margin-open-order').click();
    await expect(page).toHaveURL(accessOrigin+target);
    await expect(page.getByRole('heading',{name:f.later.number,exact:true})).toBeVisible();
    const costs=page.getByTestId('order-cost-breakdown');
    await expect(costs).toHaveAttribute('open','');
    const redo=costs.locator('[data-margin-selected="true"][data-phase="rework"]');
    await expect(redo).toContainText('Защита');await expect(redo).toContainText('4,00');await expect(redo).toContainText('0,20');
    await expect(redo).toContainText('10 мл');
    await page.setViewportSize({width:1440,height:1000});
    await page.getByTestId('order-cost').screenshot({path:info.outputPath('margin-source-order-ru.png')});
    await page.goto('/reports');await expect(page.getByTestId('margin-chart')).toBeVisible();
    await writeFile(info.outputPath('verification.json'),JSON.stringify({engine:info.project.name,version:browser.version(),
      previousWeek:read.previousWeek,currentWeek:read.currentWeek,serviceProtection:protect,serviceCare:care,unpriced:unknown.previous,
      sourceOrder:f.later.number,closedRework:{laborCents:costLine.laborCents,materialCents:costLine.materialCents,overheadCents:costLine.overheadCents,fullCents:costLine.fullCents},
      returns,currentAggregate:read.current,openOrderExcluded:true,forbiddenRoles:['reception','processing','admin'],noPreviousSalesShowsNoComparison:true,emptyPrivateReport:true,clubRestored:true,
      languages:['de','ru'],mobileWidth:390,reducedMotionMs:Math.max(...durations),motionSamples:[...new Set(scales.map(s=>Number(s.toFixed(3))))],
      keyboardDrilldown:true,openedExactOrder:true,chartAlsoInReports:true},null,2)+'\n');
  }finally{await Promise.all([worker.close(),reception.close(),admin.close()]);}
});
