'use strict';
const path=require('node:path'),fs=require('node:fs'),assert=require('node:assert/strict'),{pathToFileURL}=require('node:url');
const repo=process.env.RS_STUDIO_REPO||path.resolve(__dirname,'../..'),pw=require('node:module').createRequire(path.join(repo,'01-Application/package.json'))('@playwright/test');
const file=process.argv[2]||path.join(repo,'04-Design-References/STAGE_07_PROCESSING_WALKTHROUGH_RU.html');
const out=process.argv[3]||fs.mkdtempSync(path.join(require('node:os').tmpdir(),'rs-shift-check-'));
const check=pw.expect,url=pathToFileURL(file).href,points=[0,5,15,115,132,145,158,170,180];
function truth(m){const res={a:0,b:0,dryer:0,wait:0,review:0,redo:0,parallel:0,elapsed:m};
 for(let t=0;t<m;t++){
 const a=t>=15&&t<115,redo=t>=158&&t<170,b=(t>=15&&t<50)||(t>=123&&t<145)||redo;
 res.a+=a;res.b+=b;res.redo+=redo;res.parallel+=(a&&b);res.dryer+=t>=50&&t<123;
 res.wait+=(t>=115&&t<125)||(t>=145&&t<153)||(t>=170&&t<176);
 res.review+=(t>=125&&t<132)||(t>=153&&t<158)||(t>=176&&t<180);
 }return res;}
async function run(engine){const name=engine.name(),b=await engine.launch();
try{
 const p=await b.newPage({viewport:{width:1280,height:920}}),bugs=[],network=[];
 p.on('pageerror',e=>bugs.push(e.message));p.on('request',q=>{if(/^https?:/.test(q.url()))network.push(q.url())});
 await p.goto(url+'#shift');await p.evaluate(()=>document.fonts.ready);
 await check(p.locator('#tab-shift')).toHaveAttribute('aria-selected','true');await check(p.locator('#scoreTime')).toHaveValue('180');
 const current=await p.evaluate(()=>Array.from({length:181},(_,m)=>{
 const id=k=>document.getElementById(k),range=id('scoreTime');range.value=String(m);range.dispatchEvent(new Event('input',{bubbles:true}));
 const keys=['elapsed','a','b','dryer','wait','review'];const v=Object.fromEntries(keys.map(k=>[k,parseInt(id('score-val-'+k).textContent)]));v.redo=Number(id('scoreRedo').textContent);v.parallel=Number(id('scoreOverlap').textContent);
 return {part:id('scorePartA').textContent,v,i:Number(id('step').value),labor:Number(id('scoreLabor').textContent),wait:Number(id('scoreWait').textContent),ready:id('castReady').textContent};
 }));
 const ready=[0,0,0,0,22,22,22,22,30];
 for(let m=0;m<=180;m++){const v=truth(m),i=points.findLastIndex(s=>s<=m);assert.deepEqual(current[m],{part:m<15?'Без назначения':'22 пары',v,i,labor:v.a+v.b,wait:v.wait,ready:ready[i]+' / 30'},name+' minute '+m);}
 await p.locator('.score-notes summary').click();await check(p.locator('#scoreLog li:visible')).toHaveCount(12);
 await p.locator('[data-seek="119"]').click();await check(p.locator('#scoreLog')).toContainText('10:55–10:59 · 4 мин · идёт');
 await p.locator('[data-seek="164"]').click();await check(p.locator('#scoreClock')).toHaveText('11:44');await check(p.locator('#scoreRedo')).toHaveText('6');
 await p.locator('#scoreTime').focus();await p.keyboard.press('ArrowRight');await check(p.locator('#scoreRedo')).toHaveText('7');
 await p.locator('#tab-atelier').click();await check(p.locator('#castReady')).toHaveText('22 / 30');await check(p.locator('#castEvent')).toHaveText('Назначена доработка');
 await p.locator('#tab-shift').click();await check(p.locator('#scoreClock')).toHaveText('11:45');
 await p.locator('#prev').click();await check(p.locator('#scoreClock')).toHaveText('11:25');await p.locator('#next').click();await check(p.locator('#scoreClock')).toHaveText('11:38');
 await p.locator('#auto').click();await check(p.locator('#auto')).toHaveAttribute('aria-pressed','true');await p.locator('[data-seek="35"]').click();await check(p.locator('#auto')).toHaveAttribute('aria-pressed','false');
 const wake=p.locator('.score-wake:visible').first();const dash=()=>wake.evaluate(e=>getComputedStyle(e).strokeDashoffset);
 const d=await dash();await check.poll(dash).not.toBe(d);
 await p.locator('#motion').click();await check(wake).toHaveCSS('animation-name','none');const frozen=await dash();await p.waitForTimeout(160);assert.equal(await dash(),frozen);
 await p.emulateMedia({reducedMotion:'reduce'});await check(wake).toHaveCSS('animation-name','none');
 await p.locator('#scoreTime').focus();await p.keyboard.press('Home');await check(p.locator('#scoreEmpty')).toBeVisible();await check(p.locator('#scoreLog li:visible')).toHaveCount(0);
 await p.keyboard.press('End');await check(p.locator('#scoreClock')).toHaveText('12:00');
 for(const w of [320,390,620,768,900,1280]){
 await p.setViewportSize({width:w,height:800});
 for(const scale of [100,200]){
 await p.evaluate(x=>document.documentElement.style.fontSize=x+'%',scale);
 assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name+' page overflow '+w+' '+scale);
 assert(await p.locator('#scoreTime').evaluate(e=>e.getBoundingClientRect().width>=44),name+' slider width');
 }}
 await p.locator('.score-notes summary').click();await p.setViewportSize({width:1280,height:920});await p.evaluate(()=>document.documentElement.style.fontSize='100%');await p.locator('#shift').screenshot({path:path.join(out,name+'-shift.png')});
 await p.setViewportSize({width:390,height:820});await p.locator('[data-seek="164"]').click();await p.locator('#shift').screenshot({path:path.join(out,name+'-shift-mobile.png')});
 await p.locator('#tab-shift').focus();await p.keyboard.press('Home');await check(p.locator('#tab-atelier')).toBeFocused();
 assert.deepEqual(bugs,[]);assert.deepEqual(network,[]);return {browser:name,minutes:181,events:9,layouts:12,keyboard:true,reducedMotion:true,externalRequests:network.length,result:'pass'};
}finally{await b.close()}}
Promise.allSettled([run(pw.chromium),run(pw.webkit)]).then(res=>{for(const r of res){if(r.status==='fulfilled')console.log(JSON.stringify(r.value));else{console.error(r.reason);process.exitCode=1}}});
