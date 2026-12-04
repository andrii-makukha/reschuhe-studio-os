'use strict';
// Run with the Studio OS Node runtime. All scenarios use the standalone local fixture.
const assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path');
const repo=path.resolve(__dirname,'../..');
const pw=require('node:module').createRequire(path.join(repo,'01-Application/package.json'))('@playwright/test');
const file=process.argv[2]||path.join(repo,'04-Design-References/STAGE_07_PROCESSING_WALKTHROUGH_RU.html'), out=process.argv[3]||fs.mkdtempSync(path.join(require('node:os').tmpdir(),'reschuhe-atelier-check-'));
const url=require('node:url').pathToFileURL(path.resolve(file)).href;
const expected=[[30,0,0,0],[30,0,0,0],[0,30,0,0],[0,8,22,0],[0,8,0,22],[0,0,8,22],[0,8,0,22],[0,0,8,22],[0,0,0,30]];
const names=['waiting','work','qc','ready'];
async function run(engine){
const b=await engine.launch(),name=engine.name(),want=pw.expect,stepsChecked=[];
try{
 const p=await b.newPage({viewport:{width:1280,height:900}}),errors=[],external=[];
 const observe=p=>{p.on('pageerror',e=>errors.push(e.message));p.on('request',r=>{if(/^https?:/.test(r.url()))external.push(r.url())})};observe(p);
 await p.goto(url);await p.evaluate(()=>document.fonts.ready);await want(p.locator('#castMat')).toHaveClass(/lit/);
 await want(p.locator('#tab-atelier')).toHaveAttribute('aria-selected','true');await want(p.locator('#castStops button')).toHaveCount(9);
 const read=()=>p.locator('#castVector').getAttribute('transform');
 const live=await read();await want.poll(read).not.toBe(live);
 await p.locator('#castMat').screenshot({path:path.join(out,name+'-live1.png')});await p.waitForTimeout(350);await p.locator('#castMat').screenshot({path:path.join(out,name+'-live2.png')});
 await p.locator('#motion').click();let paused=await read();await p.waitForTimeout(250);assert.equal(await read(),paused);
 await p.locator('#castMat').screenshot({path:path.join(out,name+'-pause1.png')});await p.waitForTimeout(260);await p.locator('#castMat').screenshot({path:path.join(out,name+'-pause2.png')});
 const pixelStats=await p.evaluate(async imgs=>{
   async function decode(src){const im=new Image();im.src=src;await im.decode();const c=document.createElement('canvas');c.width=im.width;c.height=im.height;const ctx=c.getContext('2d');ctx.drawImage(im,0,0);return ctx.getImageData(0,0,c.width,c.height).data;}
   const data=await Promise.all(imgs.map(decode));
   function measure(a,b,threshold){let count=0;for(let j=0;j<a.length;j+=4){if(Math.max(Math.abs(b[j]-a[j]),Math.abs(b[j+1]-a[j+1]),Math.abs(b[j+2]-a[j+2]))>threshold)count++;}return count/(a.length/4);}
   return {motion:measure(data[0],data[1],4),pause:measure(data[2],data[3],0)};
 },['live1','live2','pause1','pause2'].map(tag=>'data:image/png;base64,'+fs.readFileSync(path.join(out,name+'-'+tag+'.png')).toString('base64')));
 assert(pixelStats.motion>.01,'visible playback');assert.equal(pixelStats.pause,0,'still frame while paused');
 const geometry=()=>p.locator('[data-plate="12"] path').first().getAttribute('d');const before=await geometry();await p.locator('#castAngle').click();assert.notEqual(await geometry(),before);
 for(const [i,counts] of expected.entries()){
   await p.locator('.cast-stop').nth(i).click();await want(p.locator('#castPosition')).toHaveText('0'+(i+1)+' / 09');
   await want(p.locator('#castReady')).toHaveText(counts[3]+' / 30');await want(p.locator('#step')).toHaveValue(String(i));
   const states=await p.locator('[data-plate]').evaluateAll(all=>all.map(e=>e.dataset.state));
   assert.deepEqual(names.map(k=>states.filter(x=>x===k||(k==='work'&&x==='rework')).length),counts);
   assert.deepEqual((await p.locator('.metric dd').allTextContents()).map(Number),counts);
   await want(p.locator('[aria-current=step]')).toHaveCount(1);stepsChecked.push(i+1);
   if(i){await want(p.locator('[data-lot="A"]')).toHaveCount(22);await want(p.locator('[data-lot="B"]')).toHaveCount(8);}
   if(i===5)var firstA=await p.locator('[data-lot="A"]').evaluateAll(g=>g.map(p=>[p.dataset.state,p.getAttribute('transform')]));
   if(i===6){assert.deepEqual(await p.locator('[data-lot="A"]').evaluateAll(g=>g.map(p=>[p.dataset.state,p.getAttribute('transform')])),firstA);
    const focus=p.locator('[data-cast-focus="2"]');await focus.focus();await p.keyboard.press('Enter');await want(focus).toBeFocused();await want(focus).toHaveAttribute('aria-pressed','true');await want(p.locator('[data-lot="A"]').first()).toHaveCSS('opacity','0.35');
    await focus.click();await want(focus).toHaveAttribute('aria-pressed','false');}
 }
 await p.locator('#next').isDisabled().then(x=>assert(x));await p.locator('#prev').click();await want(p.locator('#step')).toHaveValue('7');
 await p.locator('#tab-atelier').focus();await p.keyboard.press('ArrowRight');await want(p.locator('#overview')).toBeVisible();await want(p.locator('#optic')).toHaveClass(/gl-ready/);
 await p.keyboard.press('ArrowRight');await want(p.locator('#parts')).toBeVisible();await want(p.locator('#parts .lot')).toHaveCount(2);await p.keyboard.press('ArrowRight');await want(p.locator('#team')).toBeVisible();await want(p.locator('#worker')).toContainText('защиты');
 await p.keyboard.press('Home');await want(p.locator('#atelier')).toBeVisible();
 await p.locator('#motion').click();await p.locator('#step').selectOption('0');await p.locator('#auto').click();await want(p.locator('#step')).toHaveValue('1',{timeout:9500});await p.locator('.cast-stop').nth(6).click();await want(p.locator('#auto')).toHaveAttribute('aria-pressed','false');
 await p.evaluate(()=>{for(const n of [8,3,4,1,7,3,6])document.querySelectorAll('.cast-stop')[n].click()});await want(p.locator('#castEvent')).toHaveText('Назначена доработка');
 const loss=await p.evaluate(()=>{window.testExt=document.querySelector('#castGPU').getContext('webgl').getExtension('WEBGL_lose_context');if(window.testExt)window.testExt.loseContext();return !!window.testExt});assert(loss);
 await want(p.locator('#castVector')).toBeVisible();await want(p.locator('#castMat')).not.toHaveClass(/lit/);await p.locator('#step').selectOption('4');await p.evaluate(()=>window.testExt.restoreContext());await want(p.locator('#castMat')).toHaveClass(/lit/);
 await p.emulateMedia({reducedMotion:'reduce'});await want(p.locator('#motion')).toBeDisabled();await want(p.locator('#castVector')).toBeVisible();
 await want.poll(()=>p.evaluate(()=>document.getAnimations().filter(a=>a.playState==='running').length)).toBe(0);
 const still=await read();await p.waitForTimeout(180);assert.equal(await read(),still);
 for(const width of [1280,900,768,620,390,320]){
   await p.setViewportSize({width,height:740});
   for(const scale of [100,200]){
    await p.evaluate(v=>document.documentElement.style.fontSize=v+'%',scale);
    for(const view of ['atelier','overview','parts','team']){await p.locator('#tab-'+view).click();assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name+' overflow '+view+' '+width+'@'+scale);}
   }
 }
 const fall=await b.newPage();observe(fall);await fall.addInitScript(()=>{const f=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(t,...x){return t==='webgl'?null:f.call(this,t,...x)}});
 await fall.goto(url);await want(fall.locator('#castVector')).toBeVisible();await fall.locator('.cast-stop').nth(8).click();await want(fall.locator('#castReady')).toHaveText('30 / 30');await fall.locator('#tab-overview').click();await want(fall.locator('#poster')).toBeVisible();
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 return {engine:name,result:'pass',events:stepsChecked.length,views:4,layoutCases:48,changedPixelFraction:pixelStats.motion,pausedPixelFraction:pixelStats.pause,localOnly:true,noRuntimeErrors:true,vectorFallback:true,lossAndRestore:true,pauseAndReducedMotion:true};
}finally{await b.close()}}
Promise.allSettled([run(pw.chromium),run(pw.webkit)]).then(res=>{for(const t of res){if(t.status==='fulfilled')console.log(JSON.stringify(t.value));else{console.error(t.reason);process.exitCode=1;}}});
