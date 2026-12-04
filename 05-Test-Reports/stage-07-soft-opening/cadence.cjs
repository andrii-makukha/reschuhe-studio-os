const {pathToFileURL}=require('node:url'), path=require('node:path');
const engines=require('node:module').createRequire(path.join(process.cwd(),'01-Application/package.json'))('@playwright/test');
const url=pathToFileURL(path.resolve(process.argv[2])).href+'#period=week&view=weeks&service=coat';
(async()=>{
for(const name of ['chromium','webkit']){
 const browser=await engines[name].launch();
 try{
  const page=await browser.newPage({viewport:{width:1120,height:810},reducedMotion:'no-preference'});
  await page.goto(url);await page.evaluate(()=>document.fonts.ready);
  await page.waitForFunction(()=>!document.querySelector('[rolling]'));
  const result=await page.evaluate(async()=>{
   const times=[];let previous;
   const keys=['clean','tone','coat','leather','clean','coat'];
   for(const key of keys){
    document.querySelector('[data-service="'+key+'"]').click();
    for(let i=0;i<38;i++){
     const t=await new Promise(requestAnimationFrame); if(previous!==undefined)times.push(t-previous);previous=t;
    }
   }
   times.sort((a,b)=>a-b);
   const q=p=>Math.round(times[Math.floor((times.length-1)*p)]*100)/100;
   return {intervals:times.length,medianMs:q(.5),p95Ms:q(.95),p99Ms:q(.99),maxMs:q(1)};
  });
  console.log(JSON.stringify({browser:name,...result}));
 }finally{await browser.close();}
}
})().catch(e=>{console.error(e);process.exitCode=1});
