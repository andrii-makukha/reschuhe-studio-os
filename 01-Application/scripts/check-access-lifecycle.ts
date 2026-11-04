import assert from 'node:assert/strict';
import fs from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { chromium, webkit, expect } from '@playwright/test';
import { german } from '../src/localization/dictionaries/german';
import { russian } from '../src/localization/dictionaries/russian';
import { setTimeout as delay } from 'node:timers/promises';
import { createAccessTestRoot } from '../tests/support/access-test-root';
import { createStaffAccess } from '../src/server/staff-access/staff-access-service';

const fixture=createAccessTestRoot(),origin='http://127.0.0.1:4320';
const service=createStaffAccess(fixture.settings,{runtimeInstanceId:randomUUID()});
const password=randomBytes(32).toString('base64url');
const credentials={login:'lifecycle-owner',displayName:'TEST lifecycle owner',locale:'ru' as const,roles:['Admin','Management'] as const,password};
let owned:ReturnType<typeof spawn>|undefined;
let stopped:Promise<unknown>|undefined;
async function stop(){if(owned&&owned.exitCode===null){owned.kill('SIGTERM');await Promise.race([stopped,delay(10_000).then(()=>{throw new Error('Owned access test server did not stop');})]);}owned=undefined;}
async function start(){
  owned=spawn(process.execPath,['scripts/local-server.mjs','start','--port','4320'],{stdio:['ignore','ignore','ignore'],env:{...process.env,RS_DATA_ROOT:fixture.root,NEXT_TELEMETRY_DISABLED:'1'}});
  stopped=new Promise((resolve,reject)=>{owned!.once('exit',resolve);owned!.once('error',reject);});
  for(let attempt=0;attempt<100;attempt++){
    if(owned.exitCode!==null)throw new Error('Owned access test server exited before readiness');
    try{const response=await fetch(origin+'/api/staff-access/session',{signal:AbortSignal.timeout(1000)});if(response.status===200)return;}catch{/* bounded owned-server readiness */}
    await delay(150);
  }
  throw new Error('Access test readiness timeout');
}
const cookie=(response:Response,name:string)=>response.headers.getSetCookie().find(value=>value.startsWith(name+'='))?.split(';')[0]??'';
async function login(){
  const challenge=await fetch(origin+'/api/staff-access/session');const state=await challenge.json();
  const response=await fetch(origin+'/api/staff-access/login',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json',Cookie:cookie(challenge,'rs-studio-login-challenge'),'X-CSRF-Token':state.data.loginCsrfToken},body:JSON.stringify({login:credentials.login,password})});
  assert.equal(response.status,200,'Synthetic lifecycle login must succeed');
  const body=await response.json();assert.equal(body.data.session.employee.locale,'ru');return cookie(response,'rs-studio-session');
}
async function checkUnavailableUi(reason:'missing'|'corrupt'){
  for(const [name,type] of [['chromium',chromium],['webkit',webkit]] as const){
    const browser=await type.launch({headless:true});
    try{
      const page=await browser.newPage({viewport:{width:1280,height:900}});
      await page.goto(origin+'/login');
      await expect(page.getByRole('heading',{name:german.accessUnavailableTitle,exact:true})).toBeVisible();
      await expect(page.getByTestId('app-shell')).toHaveCount(0);
      await expect(page.getByRole('main').getByText(reason==='missing'?german.accessStorageUnavailable:german.accessSchemaIncompatible,{exact:true})).toBeVisible();
      await page.screenshot({path:`../05-Test-Reports/stage-03-storage-${reason}-${name}-de.png`,fullPage:true,animations:'disabled'});
      await page.getByRole('button',{name:german.russianLanguage,exact:true}).click();
      await expect(page.getByRole('heading',{name:russian.accessUnavailableTitle,exact:true})).toBeVisible();
      await expect(page.getByRole('main').getByText(reason==='missing'?russian.accessStorageUnavailable:russian.accessSchemaIncompatible,{exact:true})).toBeVisible();
      await page.screenshot({path:`../05-Test-Reports/stage-03-storage-${reason}-${name}-ru.png`,fullPage:true,animations:'disabled'});
      console.log(`PASS ${name}: ${reason} database shows safe DE/RU unavailable UI; workspace stays closed`);
    }finally{await browser.close();}
  }
}

try{
  await start();
  let response=await fetch(origin+'/api/staff-access/session');let body=await response.json();assert.equal(body.data.setupRequired,true);assert.equal(body.data.session,null);
  console.log('PASS explicit-only setup: migrated test dataset has no administrator and no implicit GET/bootstrap');
  await service.bootstrapAdministrator(credentials);
  const authenticatedCookie=await login();
  response=await fetch(origin+'/api/staff-access/session',{headers:{Cookie:authenticatedCookie}});body=await response.json();assert.ok(body.data.session);
  await stop();await start();
  response=await fetch(origin+'/api/staff-access/session',{headers:{Cookie:authenticatedCookie}});body=await response.json();assert.equal(body.data.session,null);assert.equal(response.headers.getSetCookie().some(value=>value.startsWith('rs-studio-session=')),false);
  await login();console.log('PASS actual server restart revokes old session, preserves accounts and employee RU locale, requires fresh login');
  const saved=fixture.settings.databasePath+'.saved';fs.renameSync(fixture.settings.databasePath,saved);
  try{
    response=await fetch(origin+'/api/staff-access/session');assert.equal(response.status,503);assert.equal(fs.existsSync(fixture.settings.databasePath),false);
    await checkUnavailableUi('missing');assert.equal(fs.existsSync(fixture.settings.databasePath),false);
  }finally{fs.renameSync(saved,fixture.settings.databasePath);}
  fs.renameSync(fixture.settings.databasePath,saved);fs.writeFileSync(fixture.settings.databasePath,'corrupt-test',{mode:0o600,flag:'wx'});
  try{
    response=await fetch(origin+'/api/staff-access/session');assert.equal(response.status,503);assert.equal(fs.readFileSync(fixture.settings.databasePath,'utf8'),'corrupt-test');
    await checkUnavailableUi('corrupt');assert.equal(fs.readFileSync(fixture.settings.databasePath,'utf8'),'corrupt-test');
  }finally{fs.unlinkSync(fixture.settings.databasePath);fs.renameSync(saved,fixture.settings.databasePath);}
  console.log('PASS missing and corrupt database fail closed through actual HTTP without creating or repairing a database');
}finally{await stop();fixture.cleanup();}
