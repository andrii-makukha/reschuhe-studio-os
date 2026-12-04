'use strict';
const fs=require('node:fs'), path=require('node:path'), assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const root=path.resolve(__dirname,'../..'), design=path.join(root,'04-Design-References');
const pw=require('node:module').createRequire(path.join(root,'01-Application/package.json'))('@playwright/test');
const output=process.argv[2] || fs.mkdtempSync(path.join(require('node:os').tmpdir(),'rs-motion-'));
fs.mkdirSync(output,{recursive:true});
const pageURL=name=>pathToFileURL(path.join(design,name)).href;
async function verify(engine) {
  const browser=await engine.launch();
  try{
    const page=await browser.newPage({viewport:{width:1080,height:780},reducedMotion:'no-preference'});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(pageURL('STAGE_07_WEEK_COMPARISON_RU.html'));
    await page.locator('#wk-series rs-readout').first().waitFor();
    await page.waitForFunction(()=>!document.querySelector('rs-readout[rolling]'));
    const sample=()=>page.evaluate(()=>{
      const host=document.querySelector('#wk-series rs-readout');
      const cells=[...host.shadowRoot.querySelectorAll('i')];
      return {final:host.textContent,digits:cells.map(c=>c.dataset.digit).join(''),
        transforms:cells.map(c=>getComputedStyle(c,'::before').transform),
        exactInAccessibility:host.shadowRoot.querySelector('.face').getAttribute('aria-hidden')==='true',
        stableLayerHidden:getComputedStyle(host.shadowRoot.querySelector('.exact')).opacity==='0',
        oneRow:Math.abs(host.shadowRoot.querySelector('.exact').getBoundingClientRect().top-host.shadowRoot.querySelector('.face').getBoundingClientRect().top)<1,
        active:host.hasAttribute('rolling')};
    });
    await page.locator('[data-service=clean]').click();
    const first=await sample();await page.waitForTimeout(80);const second=await sample();
    assert.equal(first.final,'39,17');assert.ok(first.active&&second.active&&first.exactInAccessibility&&first.stableLayerHidden&&first.oneRow);
    assert.notDeepEqual([first.digits,first.transforms],[second.digits,second.transforms]);
    assert.ok(second.transforms.some(t=>t!=='none'&&t!=='matrix(1, 0, 0, 1, 0, 0)'));
    const interrupted=await page.evaluate(()=>{
      const cell=document.querySelector('#wk-series rs-readout'), now=cell.shown;
      document.querySelector('[data-service=coat]').click();
      return Promise.resolve().then(()=>({now,start:cell.start,final:cell.textContent}));
    });
    assert.equal(interrupted.start,interrupted.now);assert.equal(interrupted.final,'64,29');
    await page.locator('[data-service=tone]').click();
    await pw.expect(page.locator('#wk-series').first()).toContainText('Услуги не было');
    await page.locator('[data-service=clean]').focus();await page.keyboard.press('Enter');
    await pw.expect(page.locator('[data-service=clean]')).toBeFocused();
    await page.emulateMedia({reducedMotion:'reduce'});await page.waitForFunction(()=>!document.querySelector('rs-readout[rolling]'));
    await page.locator('[data-service=coat]').click();
    assert.equal(await page.locator('rs-readout[rolling]').count(),0);
    assert.equal(await page.locator('#wk-analysis').evaluate(el=>el.getAnimations({subtree:true}).length),0);
    await page.emulateMedia({reducedMotion:'no-preference'});await page.locator('[data-report-view=overview]').click();
    const amount=page.locator('#contribution');
    await pw.expect(amount).toContainText('433,10');await page.locator('#period').selectOption('prior');
    await pw.expect(amount).toContainText('105,00');
    await page.waitForFunction(()=>!document.querySelector('rs-readout[rolling]'));
    await page.locator('[data-report-view=weeks]').click();
    await page.evaluate(()=>document.querySelector('#week-compare').scrollIntoView());
    await page.waitForFunction(()=>!document.querySelector('rs-readout[rolling]'));
    if(engine.name()==='chromium'){
      let index=0;
      for(const service of ['coat','clean','tone','coat']){
        await page.locator('[data-service='+service+']').click();
        for(let i=0;i<10;i++){
          await page.screenshot({path:path.join(output,'frame-'+String(index++).padStart(2,'0')+'.png')});
          await page.waitForTimeout(i===9?300:45);
        }
      }
    }
    await page.goto(pageURL('STAGE_07_REWORK_MANAGER_RU.html'));
    await page.locator('#modelMinutes').evaluate(el=>{el.value='26';el.dispatchEvent(new Event('input',{bubbles:true}));});
    assert.ok(await page.locator('#modelMargin rs-readout[rolling]').count()>0);
    await page.waitForFunction(()=>!document.querySelector('rs-readout[rolling]'));
    await page.goto(pageURL('STAGE_07_REWORK_WORKER_RU.html'));
    assert.equal(await page.locator('rs-readout').count(),0);
    assert.deepEqual(errors,[]);
    return {browser:engine.name(),version:browser.version(),changingDigitPositions:true,interruption:true,
      stableAccessibleValue:true,keyboard:true,reducedMotion:true,modelCounter:true,pageErrors:0};
  } finally {await browser.close();}
}
Promise.allSettled([verify(pw.chromium),verify(pw.webkit)]).then(results=>{
  for(const r of results)if(r.status==='fulfilled')console.log(JSON.stringify(r.value));else{console.error(r.reason);process.exitCode=1;}
});
