'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const repo = process.env.RS_STUDIO_REPO || path.resolve(__dirname, '../..');
const { chromium, webkit, expect } = require('node:module')
  .createRequire(path.join(repo, '01-Application/package.json'))('@playwright/test');
const folder = process.argv[2] || path.join(repo, '04-Design-References');
const out = process.argv[3] || fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'rs-rework-check-'));
const urls = Object.fromEntries(Object.entries({
  hub: 'STAGE_07_PROCESSING_WALKTHROUGH_RU.html',
  manager: 'STAGE_07_REWORK_MANAGER_RU.html',
  worker: 'STAGE_07_REWORK_WORKER_RU.html'
}).map(([key, name]) => [key, pathToFileURL(path.resolve(folder, name)).href]));

function expected(minute) {
  let labor = 0, review = 0;
  for (let t = 158; t < minute; t++) {
    if (t < 170) labor += 50;
    if (t >= 176) review += 60;
  }
  const material = minute >= 164 ? 240 : 0;
  const extra = labor + material + review;
  const amount = 21600 - extra;
  return { labor, material, review, extra, amount, rate: Math.round(amount * 10000 / 36000) };
}
async function checkLayout(page, role) {
  if (role === 'manager') {
    await page.locator('.lines + details summary').click();
    await page.locator('#simulator summary').click();
  }
  for (const width of [320, 390, 620, 900, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    for (const scale of [100, 200]) {
      await page.evaluate(size => document.documentElement.style.fontSize = size + '%', scale);
      const fits = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
      assert(fits, role + ' overflow at ' + width + ' / ' + scale);
    }
  }
  await page.evaluate(() => document.documentElement.style.fontSize = '100%');
}
async function run(engine) {
  const browser = await engine.launch();
  const errors = [], network = [];
  const name = engine.name();
  try {
    const page = await browser.newPage({ viewport: {width: 1160, height: 850} });
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', r => network.push(r.url()));
    await page.goto(urls.hub + '#shift');
    await page.locator('[data-seek="164"]').click();
    await page.locator('#shift a[data-case="manager"]').click();
    assert.equal(page.url(), urls.manager + '?minute=164');
    await expect(page.locator('#clock')).toHaveText('11:44');
    await expect(page.locator('#amount')).toHaveText(/210,60/);
    const results = await page.evaluate(() => {
      const range = document.getElementById('minute');
      const extract = id => Math.round(Number(document.getElementById(id).textContent.replace(/[^\d,]/g, '').replace(',', '.'))*100);
      return Array.from({length: 181}, (_, minute) => {
        range.value = String(minute);
        range.dispatchEvent(new Event('input', {bubbles:true}));
        return Object.fromEntries(Object.entries({
          labor: 'laborCost', material: 'materialCost', review: 'reviewCost', extra: 'totalExtra', amount: 'amount', rate:'rate'
        }).map(([key, id]) => [key, extract(id)]));
      });
    });
    for (const [minute, values] of results.entries()) assert.deepEqual(values, expected(minute), name+' minute '+minute);
    // Rewinding before the issue removes it, and returning to it books exactly one issue.
    for (const [time, wanted] of [[164,'210,60'],[157,'216,00'],[164,'210,60'],[170,'207,60'],[180,'205,20']]) {
      await page.locator('[data-minute="'+time+'"]').click();
      await expect(page.locator('#amount')).toHaveText(new RegExp(wanted));
    }
    await page.locator('#simulator summary').click();
    const model = await page.evaluate(() => {
      const set = (id, value) => {
        const slider = document.getElementById(id);
        slider.value = String(value); slider.dispatchEvent(new Event('input', {bubbles:true}));
      };
      return [[0,0],[12,0],[0,24],[12,24],[13,24],[12,34],[60,120]].map(([minutes,ml]) => {
        set('modelMinutes', minutes); set('modelMl', ml);
        return document.getElementById('modelMargin').textContent.split('€')[0].replace(/\s/g,'');
      });
    });
    assert.deepEqual(model, ['213,60','207,60','211,20','205,20','204,70','204,20','171,60']);
    await page.locator('#resetModel').click();
    await expect(page.locator('#modelMargin')).toHaveText(/205,20.*57,00/);
    await page.locator('#modelMinutes').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#modelMargin')).toHaveText(/204,70/);
    await expect(page.locator('#amount')).toHaveText(/205,20/);
    await page.locator('#simulator summary').click();
    await page.emulateMedia({reducedMotion:'reduce'});
    await expect(page.locator('.weave span').first()).toHaveCSS('transition-duration','0s');
    await page.locator('[data-minute="164"]').click();
    await page.locator('#backToShift').click();
    await expect(page.locator('#scoreClock')).toHaveText('11:44');
    await expect(page.locator('#scoreRedo')).toHaveText('6');
    await page.locator('#tab-team').click();
    await page.locator('#team a[data-case="worker"]').click();
    assert.equal(page.url(),urls.worker+'?minute=164');
    await expect(page.locator('#taskTitle')).toHaveText(/защиту на носках восьми пар/);
    await expect(page.locator('#reason')).toHaveText(/неполным защитным покрытием/);
    await expect(page.locator('#cleanStatus')).toHaveText(/Чистка принята/);
    await expect(page.locator('#tasks li')).toHaveCount(3);
    await page.locator('[data-minute="170"]').click();
    await expect(page.locator('#taskTitle')).toHaveText('Защита восстановлена');
    for (const [t, state] of [[0,'Ожидание назначения'],[50,'Сушка'],[145,'Очередь на проверку'],[153,'Первая проверка'],[158,'Возврат на доработку'],[180,'Проверка пройдена']]){
      await page.locator('#minute').evaluate((el,n)=>{el.value=String(n);el.dispatchEvent(new Event('input'));},t);
      await expect(page.locator('#taskState')).toHaveText(state);
    }
    // Inspect exactly what an isolated rendering of the worker role receives.
    const worker = await browser.newPage();
    worker.on('pageerror', e => errors.push(e.message));
    const workerRequests=[];
    worker.on('request', r => workerRequests.push(r.url()));
    const response=await worker.goto(urls.worker);
    const prohibited=/€|марж|стоимост|затрат|себестоим|sample\.agreedNet|centPerMl|hourlyB|quote\(|modelMargin|STAGE_07_REWORK_MANAGER/i;
    assert(!prohibited.test(await response.text()), 'financial fields in delivered worker file');
    assert(!prohibited.test(await worker.locator('body').innerText()), 'financial content visible to worker');
    assert.deepEqual(workerRequests.filter(u=>!u.startsWith('data:')), [urls.worker]);
    await checkLayout(worker, 'worker');
    await worker.setViewportSize({width:390,height:850});
    await worker.screenshot({path:path.join(out,name+'-worker-mobile.png'), fullPage:true});
    await page.goto(urls.manager);
    await checkLayout(page, 'manager');
    await page.locator('.lines + details summary').click();await page.locator('#simulator summary').click();
    await page.setViewportSize({width:1200,height:900});await page.evaluate(()=>document.fonts.ready);
    await page.screenshot({path:path.join(out,name+'-manager.png'),fullPage:true});
    assert.deepEqual(errors,[]);
    assert.deepEqual(network.filter(u=>/^https?:/i.test(u)),[]);
    return {engine:name, minutes:181, scenarioCombinations:7, roleLayouts:20, isolatedWorkerPayload:true, status:'pass'};
  } finally { await browser.close(); }
}
Promise.allSettled([run(chromium), run(webkit)]).then(results=>{
  for(const result of results){
    if(result.status==='fulfilled') console.log(JSON.stringify(result.value));
    else {console.error(result.reason);process.exitCode=1;}
  }
});
