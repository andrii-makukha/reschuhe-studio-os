'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const root=path.resolve(__dirname,'../..');
const pw=require('node:module').createRequire(path.join(root,'01-Application/package.json'))('@playwright/test');
const url=require('node:url').pathToFileURL(path.join(root,'04-Design-References/STAGE_07_STUDIO_MARGIN_RU.html')).href;
async function verify(name){
  const browser=await pw[name].launch();
  try {
    const page=await browser.newPage({viewport:{width:1120,height:810},reducedMotion:'no-preference'});
    const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.goto(url+'#period=week&view=weeks&service=coat');
    await page.evaluate(()=>document.fonts.ready);await page.waitForFunction(()=>!document.querySelector('[rolling]'));
    const result=await page.evaluate(async()=>{
      const marker=document.querySelector('#wk-choices .choice-marker');
      const oldTop=marker.getBoundingClientRect().top;
      const target=document.querySelector('[data-service=clean]');target.click();
      const reason=document.querySelector('#wk-reasons'), clip=reason.parentElement;
      // Sample the actual browser animations at an exact interior point to avoid scheduler jitter.
      void getComputedStyle(marker).transform;
      const movement=marker.getAnimations().find(a=>a.transitionProperty==='transform');
      const outer=clip.getAnimations()[0],inner=reason.getAnimations()[0];
      const heading=document.querySelector('#wk-label').getAnimations()[0];
      for(const a of [movement,outer,inner,heading]){if(!a)throw Error('missing native transition');a.pause();}
      movement.currentTime=75;heading.currentTime=90;outer.currentTime=110;inner.currentTime=110;
      const middle=marker.getBoundingClientRect().top, destination=target.getBoundingClientRect().top;
      const readShift=el=>new DOMMatrixReadOnly(getComputedStyle(el).transform).m42;
      const cut=readShift(clip), content=readShift(reason);
      const rightAfter=reason.getBoundingClientRect().top;
      const headingShift=readShift(document.querySelector('#wk-label'));
      const chart=document.querySelector('.wk-bar i');
      const graphDuration=getComputedStyle(chart).transitionDuration;
      const times=[movement,heading,outer].map(a=>a.effect.getTiming().duration);
      for(const a of [movement,outer,inner,heading])a.play();
      return {oldTop,middle,destination,cut,content,rightAfter,headingShift,graphDuration,times,title:document.querySelector('#wk-service').innerText};
    });
    assert.deepEqual(result.times,[150,300,420]);
    assert.ok(result.middle<result.oldTop-1 && result.middle>result.destination+1,'marker must travel between real controls');
    assert.ok(result.cut < -1 && Math.abs(result.cut+result.content)<1,'the reveal must keep the content still');
    assert.ok(result.headingShift>1);assert.equal(result.graphDuration,'0.44s');assert.equal(result.title,'Чистка');
    await page.evaluate(()=>{for(const id of ['tone','coat','clean','leather','coat'])document.querySelector('[data-service='+id+']').click();});
    await page.waitForFunction(()=>!document.querySelector('rs-readout[rolling]')&&!document.querySelector('.revealing'));
    const aligned=()=>page.evaluate(()=>{
      const group=document.querySelector('#wk-choices');
      const marker=group.querySelector('.choice-marker').getBoundingClientRect(), selected=group.querySelector('[aria-pressed=true]').getBoundingClientRect();
      return [Math.abs(marker.y-selected.y),Math.abs(marker.x-selected.x),Math.abs(marker.width-selected.width)];
    });
    assert.ok((await aligned()).every(n=>n<2));await pw.expect(page.locator('[data-service=coat]')).toBeFocused();
    await page.setViewportSize({width:390,height:810});await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    assert.ok((await aligned()).every(n=>n<2));
    await page.locator('[data-service=clean]').click();await page.emulateMedia({reducedMotion:'reduce'});
    await page.waitForFunction(()=>!document.querySelector('rs-readout[rolling]')&&!document.querySelector('.revealing'));
    await page.locator('[data-service=coat]').click();
    assert.equal(await page.locator('#week-compare').evaluate(el=>el.getAnimations({subtree:true}).length),0);
    assert.deepEqual(errors,[]);return {browser:name,version:browser.version(),durationsMs:result.times,
      markerMidflight:true,apertureTextAnchored:true,repeatedSelection:true,mobileAlignment:true,reducedMotion:true};
  } finally {await browser.close();}
}
Promise.allSettled(['chromium','webkit'].map(verify)).then(results=>{
  for(const r of results)if(r.status==='fulfilled')console.log(JSON.stringify(r.value));else{console.error(r.reason);process.exitCode=1;}
});
