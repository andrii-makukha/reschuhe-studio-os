'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {pathToFileURL} = require('node:url');
const repo = path.resolve(__dirname,'../..');
const pw=require('node:module').createRequire(path.join(repo,'01-Application/package.json'))('@playwright/test');
const file=path.join(repo,'04-Design-References/STAGE_07_STUDIO_MARGIN_RU.html');
const url=pathToFileURL(file).href, output=process.argv[2]||fs.mkdtempSync(path.join(os.tmpdir(),'rs-weeks-'));
fs.mkdirSync(output,{recursive:true});
// Reconciled per-service euro cents. The first week includes only private orders.
const previous={clean:[12000,7300,0],coat:[5600,2000,0],leather:[3000,800,0]};
const current={
  any:{clean:[56400,25600,490],coat:[23500,8900,2150],tone:[5500,2600,2350]},
  private:{clean:[20400,10100,490],coat:[4300,1600,320],tone:[5500,2600,2350]},
  club:{clean:[36000,15500,0],coat:[19200,7300,1830]}
};
const contribution=([n,b,l])=>n-b-l;
const parse=text=>text==='—'?null:Math.round(100*Number(text.replaceAll('−','-').replace(/[^\d,\-+]/g,'').replace(',','.')));
const rates=x=>x?Math.round(10000*contribution(x)/x[0]):null;
function diff(a,b,pick){
  if(!a||!b)return null;
  return Math.round(10000*(pick(b)/b[0]-pick(a)/a[0]));
}
const total=obj=>Object.values(obj).reduce((a,b)=>a.map((v,i)=>v+b[i]),[0,0,0]);
async function run(name){
  const browser=await pw[name].launch(), ctx=await browser.newContext({viewport:{width:1180,height:940}});
  const errors=[],external=[];
  try{
    const page=await ctx.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',r=>{if(/^https?:/.test(r.url()))external.push(r.url())});
    const entry=path.join(path.dirname(file),'STAGE_07_WEEK_COMPARISON_RU.html');
    await page.goto(pathToFileURL(entry).href);
    await pw.expect(page.locator('#wk-service')).toHaveText('Защита');
    await pw.expect(page.locator('#week-compare')).toBeVisible();
    await page.goto(url);
    const at=s=>page.locator(s), button=k=>at('[data-service="'+k+'"]');
    const clickWeek=()=>at('[data-report-view="weeks"]').click();
    const text=async s=>(await at(s).innerText()).trim();
    const expect=pw.expect;
    await clickWeek();await expect(at('#wk-service')).toHaveText('Защита');
    await expect(at('#registry')).toBeHidden();await expect(at('#period')).toBeHidden();
    await at('#wk-math summary').click();await at('#wk-sources summary').click();
    let selections=0;
    for(const ch of ['any','private','club']){
      await at('#channel').selectOption(ch);
      const a=ch==='club'?{}:previous,b=current[ch];
      const aa=Object.keys(a).length?total(a):null,bb=total(b);
      const globalRates=(await text('#wk-total')).split(' → ').map(parse);
      assert.deepEqual(globalRates,[rates(aa),rates(bb)]);
      if(aa)assert.equal(parse(await text('#wk-total-delta')),diff(aa,bb,contribution));
      else await expect(at('#wk-total-delta')).toHaveText(/нет базы/);
      for(const key of ['clean','coat','tone','leather']){
        const first=a[key],last=b[key];
        if(!first&&!last){await expect(button(key)).toBeHidden();continue;}
        await button(key).click();selections++;
        await expect(button(key)).toBeFocused();await expect(button(key)).toHaveAttribute('aria-pressed','true');
        assert.deepEqual((await button(key).locator('.wk-comparison span').innerText()).split(' → ').map(parse),[rates(first),rates(last)]);
        const vals=await at('#wk-ledger tbody tr').evaluateAll(rows=>rows.map(r=>[...r.cells].slice(1).map(td=>td.textContent)));
        const cols=x=>x?[...x,contribution(x),rates(x)]:[null,null,null,null,null];
        assert.deepEqual(vals.map(r=>parse(r[0])),cols(first));assert.deepEqual(vals.map(r=>parse(r[1])),cols(last));
        if(first&&last){
          assert.equal(parse(await text('#wk-direction')),diff(first,last,contribution));
          assert.deepEqual((await at('#wk-effects b').allTextContents()).map(parse),[
            diff(first,last,x=>x[0]-x[1]),diff(first,last,x=>-x[2])]);
        }else{
          await expect(at('#wk-direction')).toHaveText(first?'Только в первой':'Только во второй');
          await expect(at('#wk-effects')).toHaveText(/не рассчитывается/);
        }
        assert.equal(await at('#wk-receipts [data-receipt="10"]').count(),0);
      }
    }
    await at('#channel').selectOption('any');await button('coat').click();
    await expect(at('[data-cause="coat"]')).toHaveText(/3 возврата.*21,50.*мастер 12,50.*материалы 4,80.*проверка 4,20/);
    assert.equal(parse(await text('[data-cause="coat"] b')),-915);
    await at('[data-cause="coat"] summary').click();
    assert.deepEqual(await at('[data-cause-order]').evaluateAll(items=>items.map(it=>it.dataset.causeOrder)),['09','07','06']);
    await expect(at('[data-cause-order="07"]')).toHaveText(/по этой причине 3,20/);
    await at('[data-cause-order="07"]').click();await expect(at('[data-order="07"] summary')).toBeFocused();
    await clickWeek();await expect(button('coat')).toHaveAttribute('aria-pressed','true');
    await expect(at('[data-receipt="07"]')).toHaveText(/23,00.*3,20/);
    await button('tone').click();await expect(at('[data-receipt="07"]')).toHaveText(/55,00.*23,50/);
    await expect(at('[data-cause="coat"]')).toHaveCount(0);
    await at('[data-receipt="07"]').focus();await page.keyboard.press('Enter');
    await expect(at('[data-order="07"] summary')).toBeFocused();await expect(at('[data-order="07"]')).toHaveAttribute('open','');
    await page.reload();await expect(at('[data-order="07"] summary')).toBeFocused();
    await clickWeek();await expect(button('tone')).toHaveAttribute('aria-pressed','true');
    await page.reload();await expect(at('#wk-service')).toHaveText('Восстановление цвета');
    await button('coat').focus();await page.keyboard.press('Space');
    await expect(at('#wk-service')).toHaveText('Защита');
    await at('#wk-sources summary').click();await at('[data-receipt="03"]').click();
    await expect(at('#period')).toHaveValue('prior');await expect(at('[data-order="03"] summary')).toBeFocused();
    await clickWeek();await at('#channel').selectOption('club');await at('[data-receipt="09"]').click();
    await expect(at('#channel')).toHaveValue('club');await expect(at('#period')).toHaveValue('week');
    await at('[data-order="09"] a').click();await page.waitForURL(/REWORK_MANAGER/);
    await page.locator('a[href*="STUDIO_MARGIN"]').click();await expect(at('[data-order="09"] summary')).toBeFocused();
    await page.goto(url+'#period=prior&channel=club&view=weeks&service=leather');
    await expect(at('#wk-service')).toHaveText('Чистка');await expect(at('#channel')).toHaveValue('club');
    await page.goto(url+'#period=week&view=weeks&service=coat');await expect(at('#wk-service')).toHaveText('Защита');
    await at('#wk-math summary').click();await at('#wk-sources summary').click();
    for(const width of [320,390,620,900,1280])for(const scale of [100,200]){
      await page.setViewportSize({width,height:900});
      await page.evaluate(scale=>{document.documentElement.style.fontSize=scale+'%'},scale);
      const size=await page.evaluate(()=>({w:document.documentElement.clientWidth,s:document.documentElement.scrollWidth,
        out:[...document.querySelectorAll('#week-compare button:not([hidden]), #wk-ledger td, #wk-series b')].filter(x=>x.scrollWidth>x.clientWidth+3).map(x=>x.textContent).slice(0,3)}));
      assert.ok(size.s<=size.w+1,name+' '+width+'@'+scale+' document '+JSON.stringify(size));
      assert.deepEqual(size.out,[],name+' '+width+'@'+scale);
    }
    await page.evaluate(()=>document.documentElement.style.fontSize='100%');
    await page.emulateMedia({reducedMotion:'reduce'});
    assert.equal(await at('.wk-bar i').first().evaluate(x=>parseFloat(getComputedStyle(x).transitionDuration)),0);
    await at('#wk-sources summary').click();await at('#wk-math summary').click();
    await at('h1').evaluate(x=>window.scrollTo(0,0));
    await page.setViewportSize({width:1180,height:900});await page.evaluate(()=>document.fonts.ready);
    await page.screenshot({path:path.join(output,name+'-wide.png'),fullPage:true});
    if(name==='chromium'){
      await page.setViewportSize({width:1060,height:800});
      for(const key of ['coat','clean','tone']){
        await button(key).click();
        await at('#week-compare').evaluate(x=>window.scrollTo({top:window.scrollY+x.getBoundingClientRect().top-60,behavior:'instant'}));
        await page.screenshot({path:path.join(output,'frame-'+key+'.png')});
      }
    }
    await button('coat').click();await page.setViewportSize({width:390,height:800});
    await page.evaluate(()=>window.scrollTo(0,0));
    await page.screenshot({path:path.join(output,name+'-mobile.png'),fullPage:true});
    // Isolated fixture: moving a reworked order into week one must give week two a positive rework effect.
    const original=fs.readFileSync(file,'utf8'), altered=original.replace("2, 'private', '2026-11-05'","2, 'private', '2026-11-04'");
    assert.notEqual(original,altered);
    const fixture=await ctx.newPage();await fixture.setContent(altered);
    await fixture.locator('[data-report-view="weeks"]').click();await fixture.locator('[data-service="clean"]').click();
    assert.equal(parse(await fixture.locator('[data-cause="clean"] b').innerText()),211);
    assert.equal(parse(await fixture.locator('#wk-effects b').last().innerText()),211);
    await fixture.close();assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    return {browser:name,version:browser.version(),status:'pass',serviceSelections:selections,channels:3,
      layoutChecks:10,priorWeekReturnCredit:true,sourceDrillAndReload:true,reducedMotion:true,externalRequests:external.length,pageErrors:errors.length};
  }finally{await browser.close();}
}
Promise.allSettled(['chromium','webkit'].map(run)).then(results=>{
  for(const result of results)if(result.status==='fulfilled')console.log(JSON.stringify(result.value));
  else {console.error(result.reason);process.exitCode=1;}
});
