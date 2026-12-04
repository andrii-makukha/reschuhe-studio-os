'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const repo = process.env.RS_STUDIO_REPO || path.resolve(__dirname, '../..');
const pw = require('node:module').createRequire(path.join(repo,'01-Application/package.json'))('@playwright/test');
const directory = process.argv[2] || path.join(repo,'04-Design-References');
const output = process.argv[3] || fs.mkdtempSync(path.join(require('node:os').tmpdir(),'rs-period-check-'));
const reportURL = pathToFileURL(path.resolve(directory,'STAGE_07_STUDIO_MARGIN_RU.html')).href;
// Hand-reconciled totals: order count, agreed amount, standard costs, exception costs.
const cohorts = {
  week: {any:[6,85400,37100,4990], club:[2,55200,22800,1830], private:[4,30200,14300,3160]},
  prior:{any:[3,20600,10100,0], club:[0,0,0,0], private:[3,20600,10100,0]},
  all:  {any:[9,106000,47200,4990],club:[2,55200,22800,1830],private:[7,50800,24400,3160]}
};
const number = text => Math.round(Number(text.replace(/[^\d,\-]/g,'').replace(',','.'))*100);
async function money(page,id) {return number(await page.locator('#'+id).innerText());}
async function run(engine) {
  const browser = await engine.launch(), name = engine.name();
  try {
    const page=await browser.newPage({viewport:{width:1220,height:900}});
    const errors=[], external=[];
    page.on('pageerror',err=>errors.push(err.message));
    page.on('request',request=>{if(/^https?:/.test(request.url()))external.push(request.url());});
    await page.goto(reportURL);
    await page.evaluate(()=>document.fonts.ready);
    const ranks=page.locator('button.rank'), list=page.locator('details.order');
    for (const [period,channels] of Object.entries(cohorts)){
      await page.locator('#period').selectOption(period);
      for (const [channel,[n,net,base,loss]] of Object.entries(channels)){
        await page.locator('#channel').selectOption(channel);
        await pw.expect(list).toHaveCount(n);
        assert.equal(await money(page,'net'),net);
        assert.equal(await money(page,'base'),base);
        assert.equal(await money(page,'loss'),loss);
        assert.equal(await money(page,'contribution'),net-base-loss);
        if(net) assert.equal(await money(page,'ratio'),Math.round(10000*(net-base-loss)/net));
        else await pw.expect(page.locator('#ratio')).toHaveText('—');
        const pctValues=await list.locator('.margin-cell strong').allTextContents();
        assert.equal(pctValues.map(number).reduce((a,b)=>a+b,0),net-base-loss);
        assert.equal((await list.locator('.loss-cell strong').allTextContents()).map(number).reduce((a,b)=>a+b,0),loss);
        if(!n) await pw.expect(page.locator('#empty')).toBeVisible();
        if(n&&!loss)await pw.expect(page.locator('#noReasons')).toHaveText(/первого раза/);
        await pw.expect(page.locator('[data-order="10"]')).toHaveCount(0);
      }
    }
    await page.locator('#period').selectOption('week');await page.locator('#channel').selectOption('any');
    const reasonOrder=()=>ranks.evaluateAll(items=>items.map(b=>b.dataset.reason));
    assert.deepEqual(await reasonOrder(),['tone','coat','clean']);
    assert.equal(await money(page,'contribution'),43310);
    await pw.expect(page.locator('#frequency')).toHaveText(/5 возвратов.*4 заказа с доработкой из 6/);
    const expected={tone:{ids:['07'],cost:2350},coat:{ids:['09','07','06'],cost:2150},clean:{ids:['04'],cost:490}};
    for(const [reason,{ids,cost}] of Object.entries(expected)){
      await page.locator('[data-reason="'+reason+'"]').click();
      assert.deepEqual(await list.evaluateAll(l=>l.map(row=>row.dataset.order)),ids);
      assert.equal((await list.locator('.loss-cell strong').allTextContents()).map(number).reduce((a,b)=>a+b,0),cost);
      assert.equal(await money(page,'contribution'),43310);
    }
    await page.locator('#clear').click();await pw.expect(page.locator('[data-reason="clean"]')).toBeFocused();
    await page.locator('[data-sort="count"]').focus();await page.keyboard.press('Enter');
    assert.deepEqual(await reasonOrder(),['coat','tone','clean']);
    await pw.expect(page.locator('[data-reason="coat"] .rank-number')).toHaveText('3 возврата');
    await page.locator('[data-reason="coat"]').click();
    const double=page.locator('[data-order="07"]');
    await double.locator('summary').click();
    await pw.expect(double.locator('.event-line')).toHaveCount(2);
    assert.deepEqual((await double.locator('.details-data dd').allTextContents()).map(number),[7800,3500,2670,2090]);
    assert.equal(number(await double.locator('.loss-cell strong').innerText()),320);
    const club=page.locator('[data-order="09"]');
    await club.locator('summary').click();
    await club.locator('a').click();
    await pw.expect(page.locator('#clock')).toHaveText('12:00');
    assert.deepEqual(await Promise.all(['net','baseCost','totalExtra','amount','rate'].map(id=>money(page,id))),[36000,14400,1080,20520,5700]);
    await page.locator('#periodReport').click();
    await pw.expect(page.locator('[data-reason="coat"]')).toHaveAttribute('aria-pressed','true');
    await pw.expect(page.locator('[data-sort="count"]')).toHaveAttribute('aria-pressed','true');
    await pw.expect(club).toHaveAttribute('open','');
    await pw.expect(club.locator('summary')).toBeFocused();
    await page.locator('#channel').selectOption('private');
    await pw.expect(page.locator('#clear')).toBeHidden();
    await page.emulateMedia({reducedMotion:'reduce'});
    await page.locator('[data-sort="cost"]').click();
    await pw.expect(page.locator('.rib').first()).toHaveCSS('transition-duration','0s');
    await pw.expect.poll(()=>page.evaluate(()=>document.getAnimations().some(a=>a.playState==='running'))).toBe(false);
    await page.locator('#channel').selectOption('any');
    for(const width of [320,390,620,900,1220]){
      await page.setViewportSize({width,height:850});
      for(const scale of [100,200]){
        await page.evaluate(v=>document.documentElement.style.fontSize=v+'%',scale);
        assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name+' overflow '+width+' '+scale);
        assert(await page.locator('#period').evaluate(n=>n.getBoundingClientRect().height>=44),'touch target');
      }
    }
    await page.evaluate(()=>document.documentElement.style.fontSize='100%');
    await page.setViewportSize({width:1220,height:880});
    await page.screenshot({path:path.join(output,name+'-wide.png'),fullPage:true});
    await page.setViewportSize({width:390,height:800});
    await page.locator('[data-sort="count"]').click();
    await page.locator('[data-reason="coat"]').click();
    await club.locator('summary').click();
    await page.screenshot({path:path.join(output,name+'-mobile.png'),fullPage:true});
    await page.goto(reportURL+'#period=prior&channel=club&reason=coat&sort=count');
    await pw.expect(page.locator('#clear')).toBeHidden();await pw.expect(list).toHaveCount(0);
    assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
    return {browser:name,cohorts:9,reasonSelections:3,screenSizesAndScales:10,clubReconciles:true,returnToOrder:true,localOnly:true,status:'pass'};
  } finally { await browser.close(); }
}
Promise.allSettled([run(pw.chromium),run(pw.webkit)]).then(results=>{
  for(const result of results) {
    if(result.status==='fulfilled')console.log(JSON.stringify(result.value));
    else {console.error(result.reason);process.exitCode=1;}
  }
});
