import {startTestMailbox} from '../tests/support/test-mailbox';
import { ensureTestShelf } from '../tests/support/intake-shelf-fixture';
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createAccessTestRoot } from '../tests/support/access-test-root';
import { createStaffAccess } from '../src/server/staff-access/staff-access-service';
import type { AccessRole } from '../src/staff-access/access-contract';

const run=process.env.RS_BROWSER_RUN??'';
if(run&&!/^[a-z0-9-]{1,60}$/.test(run))throw new Error('Invalid browser evidence run tag');
const suffix=run?`-${run}`:'';
const forwarded:string[]=[],requested:string[]=[];
const args=process.argv.slice(2);
for(let index=0;index<args.length;index++){
  const argument=args[index]!;
  if(argument==='--project')requested.push(args[++index]??'');
  else if(argument.startsWith('--project='))requested.push(argument.slice('--project='.length));
  else forwarded.push(argument);
}
const projects=[...new Set(requested.length?requested:['chromium','webkit'])];
if(projects.some(project=>project!=='chromium'&&project!=='webkit'))throw new Error('Only configured Chromium/WebKit projects are supported');
const suites=[
  {scope:'studio-interface',files:['tests/browser/studio-interface.spec.ts']},
  {scope:'system-health',files:['tests/browser/system-health.spec.ts']},
  {scope:'service-quality',files:['tests/browser/service-quality.spec.ts']},
  {scope:'service-margin',files:['tests/browser/service-margin.spec.ts']},
  {scope:'shift-plan',files:['tests/browser/shift-plan.spec.ts']},
  {scope:'day-summary',files:['tests/browser/day-summary.spec.ts']},
  {scope:'mail-channels',files:['tests/browser/mail-channels.spec.ts']},
  {scope:'pickup-mail',files:['tests/browser/pickup-mail.spec.ts']},
  {scope:'document-mail',files:['tests/browser/document-mail.spec.ts']},
  {scope:'accounting-register',files:['tests/browser/accounting-register.spec.ts']},
  {scope:'customer-order-card',files:['tests/browser/customer-order-card.spec.ts']},
  {scope:'invoice-archive',files:['tests/browser/invoice-archive.spec.ts']},
  {scope:'reception-documents',files:['tests/browser/reception-documents.spec.ts']},
  {scope:'reception-journey',files:['tests/browser/reception-journey.spec.ts']},
  {scope:'guided-intake',files:['tests/browser/guided-intake.spec.ts']},
  {scope:'intake-one-screen',files:['tests/browser/intake-one-screen.spec.ts']},
  {scope:'language-switch',files:['tests/browser/language-switch.spec.ts']},
  {scope:'historical-cost',files:['tests/browser/historical-cost.spec.ts']},
  {scope:'stock-acceptance',files:['tests/browser/stock-acceptance.spec.ts']},
  {scope:'equipment',files:['tests/browser/equipment.spec.ts']},
  {scope:'stock-count',files:['tests/browser/stock-count.spec.ts']},
  {scope:'material-use',files:['tests/browser/material-use.spec.ts']},
  {scope:'customer-signing',files:['tests/browser/customer-signing.spec.ts']},
  {scope:'camera-devices',files:['tests/browser/camera-devices.spec.ts']},
  {scope:'password-recovery',files:['tests/browser/password-recovery.spec.ts']},
  {scope:'work-review',files:['tests/browser/work-review.spec.ts']},
  {scope:'express-capacity',files:['tests/browser/express-capacity.spec.ts']},
  {scope:'intake-s02',files:['tests/browser/intake-s02.spec.ts']},
  {scope:'shared-mac',files:['tests/browser/shared-mac.spec.ts']},
  {scope:'foundation',files:['tests/browser/foundation.spec.ts','tests/browser/workspace.spec.ts']},
  {scope:'customers',files:['tests/browser/customer-http.spec.ts','tests/browser/customer-workspace.spec.ts']},
  {scope:'intake-photos',files:['tests/browser/intake-photos.spec.ts']},
  {scope:'passports',files:['tests/browser/asset-passport.spec.ts']},
  {scope:'photo-gallery',files:['tests/browser/photo-gallery.spec.ts']},
  {scope:'orders',files:['tests/browser/order-http.spec.ts']},
  {scope:'order-ui',files:['tests/browser/order-workspace.spec.ts']},
  {scope:'pricing-http',files:['tests/browser/pricing-http.spec.ts']},
  {scope:'pricing-ui',files:['tests/browser/pricing-workspace.spec.ts']},
  {scope:'processing',files:['tests/browser/processing-queue.spec.ts']},
  {scope:'responsibility',files:['tests/browser/processing-responsibility.spec.ts']},
  {scope:'workday-acceptance',files:['tests/browser/workday-acceptance.spec.ts']},
  {scope:'stock',files:['tests/browser/stock.spec.ts']},
  {scope:'drying',files:['tests/browser/drying.spec.ts']},
  {scope:'treatment',files:['tests/browser/processing-treatment.spec.ts']},
  {scope:'pickup',files:['tests/browser/pickup-workspace.spec.ts']},
  {scope:'timesheets',files:['tests/browser/timesheets.spec.ts']},
  {scope:'amendments',files:['tests/browser/shift-amendments.spec.ts']},
  {scope:'corrections',files:['tests/browser/shift-corrections.spec.ts']},
  {scope:'shifts',files:['tests/browser/shifts.spec.ts']},
  {scope:'shift-control',files:['tests/browser/shift-control.spec.ts']},
  {scope:'aftercare',files:['tests/browser/aftercare-workspace.spec.ts']},
  {scope:'quality',files:['tests/browser/processing-quality.spec.ts']},
  {scope:'atelier',files:['tests/browser/atelier-visual.spec.ts']},
  {scope:'branding',files:['tests/browser/brand-identity.spec.ts']},
  {scope:'access',files:['tests/browser/access-http.spec.ts','tests/browser/access-cookie-race.spec.ts','tests/browser/staff-access.spec.ts']},
  {scope:'remembered-sign-in',files:['tests/browser/remembered-sign-in.spec.ts']},
  {scope:'theme',files:['tests/browser/theme.spec.ts']},
  {scope:'states',files:['tests/browser/states.spec.ts']},
  {scope:'navigation',files:['tests/browser/navigation.spec.ts']},
  {scope:'settings',files:['tests/browser/settings.spec.ts']},
  {scope:'profile-sign-in',files:['tests/browser/profile-sign-in.spec.ts']},
  {scope:'early-clicks',files:['tests/browser/early-clicks.spec.ts']},
  {scope:'scanner-input',files:['tests/browser/scanner-input.spec.ts']},
];
const fileArgs=forwarded.filter(argument=>argument.includes('.spec.')||argument.startsWith('tests/'));
const knownFiles=new Set(suites.flatMap(suite=>suite.files));
// Explicitly combining suites must preserve each suite's original data and storage directory.
const useSuiteFixtures=fileArgs.length>1 && fileArgs.every(file=>knownFiles.has(file));
const bundles=useSuiteFixtures
  ? suites.map(suite=>({...suite,files:suite.files.filter(file=>fileArgs.includes(file))})).filter(suite=>suite.files.length)
  : fileArgs.length?[{scope:'selected',files:[]}]:suites;
const options=useSuiteFixtures?forwarded.filter(arg=>!knownFiles.has(arg)):forwarded;
const runs=projects.flatMap(project=>bundles.map(bundle=>({project,...bundle})));
const results:Record<string,unknown>[]=[];
let child:ReturnType<typeof spawn>|undefined,interrupted=false;
const stop=()=>{interrupted=true;child?.kill('SIGINT');};
process.once('SIGINT',stop);process.once('SIGTERM',stop);
try{
  for(const {project,scope,files} of runs){
    if(interrupted)break;
    // Each browser/suite owns a physical dataset. Real global rate limits remain unchanged; unrelated suites do not consume each other's budget.
    const fixture=createAccessTestRoot();
    let mailbox:Awaited<ReturnType<typeof startTestMailbox>>|undefined;
    try{
      if(['system-health','document-mail','pickup-mail','mail-channels'].includes(scope)||options.some(arg=>/(?:system-health|pickup-mail|document-mail|mail-channels)\.spec/.test(arg)))mailbox=await startTestMailbox(fixture.root);
      const runtimeInstanceId=randomUUID();
      const service=createStaffAccess(fixture.settings,{runtimeInstanceId});
      const credentials:Record<string,{login:string;password:string;id:string}>={};
      const secret=()=>randomBytes(32).toString('base64url'),password=secret();
      const owner=await service.bootstrapAdministrator({login:'test-owner',displayName:'TEST Owner',locale:'de',roles:['Admin','Management'],password});
      credentials.owner={login:owner.login,password,id:owner.id};
      const administrator=await service.login(credentials.owner);
      // The first-run intake scenario owns an empty directory. Other suites start with a physical intake shelf.
      if (scope!=='intake-s02' && !options.some(s=>s.includes('intake-s02.spec'))) ensureTestShelf(fixture.settings,runtimeInstanceId,administrator.token);
      const accounts:[string,AccessRole[]][]=[['admin',['Admin']],['management',['Management']],['reception',['Reception']],['processing',['ProcessingEmployee']]];
      const workday=scope==='workday-acceptance'||options.some(arg=>arg.includes('workday-acceptance.spec'));
      const shiftPlan=scope==='shift-plan'||options.some(arg=>arg.includes('shift-plan.spec'));
      // F74: the shift-control suite walks a week on the test clock and shows the "shift ending" tile before sign-in.
      const shiftControl=scope==='shift-control'||options.some(arg=>arg.includes('shift-control.spec'));
      const margin=scope==='service-margin'||options.some(arg=>arg.includes('service-margin.spec'));
      const qualityReport=scope==='service-quality'||options.some(arg=>arg.includes('service-quality.spec'));
      const historicalCost=scope==='historical-cost'||options.some(arg=>arg.includes('historical-cost.spec'));
      const register=scope==='accounting-register'||options.some(arg=>arg.includes('accounting-register.spec'));
      const amendments=scope==='amendments'||options.some(arg=>arg.includes('shift-amendments.spec'));
      if(workday||shiftPlan||shiftControl||historicalCost||['responsibility','treatment','quality','shifts','amendments','shared-mac','day-summary'].includes(scope)||options.some(arg=>/(?:processing-(?:responsibility|treatment|quality)|shifts|shift-amendments|shared-mac|day-summary)\.spec/.test(arg)))accounts.push(['processing2',['ProcessingEmployee']]);
      for(const [name,roles]of accounts){
        const temporary=secret(),finalPassword=secret();
        const employee=await service.createEmployee(administrator.token,{login:`test-${name}`,displayName:`TEST ${name}`,locale:'de',roles,password:temporary,commandId:randomUUID()});
        const first=await service.login({login:employee.login,password:temporary});
        await service.changeOwnPassword(first.token,{currentPassword:temporary,newPassword:finalPassword,commandId:randomUUID()});
        credentials[name]={login:employee.login,password:finalPassword,id:employee.id};
      }
      // F78: profile tiles are the default sign-in. Suites written for the login form keep that form, which stays a
      // setting of its own ("access.sign-in" = login); the profile-sign-in and settings suites use the default tiles.
      const tileSuite=['profile-sign-in','settings','shift-control'].includes(scope)||options.some(arg=>/(?:profile-sign-in|settings|shift-control)\.spec/.test(arg));
      if(!tileSuite){
        const {openAccessDatabase}=await import('../src/server/database/access-database');
        const {changeSetting}=await import('../src/server/settings/settings-store');
        const connection=openAccessDatabase(fixture.settings);
        try{changeSetting(connection.sqlite,owner.id,{key:'access.sign-in',value:'login',expectedVersion:0,commandId:randomUUID()});}finally{connection.close();}
      }
      // Suites on the shared workday test clock jump hours ahead; they keep the earlier 15-minute idle time.
      if(workday||shiftPlan||shiftControl||historicalCost||margin||qualityReport||register){
        const {openAccessDatabase}=await import('../src/server/database/access-database');
        const {changeSetting}=await import('../src/server/settings/settings-store');
        const connection=openAccessDatabase(fixture.settings);
        try{changeSetting(connection.sqlite,owner.id,{key:'security.idle-minutes',value:15,expectedVersion:0,commandId:randomUUID()});}finally{connection.close();}
      }
      if(scope==='corrections'||options.some(arg=>arg.includes('shift-corrections.spec'))){
        // Seed a missed end yesterday on the isolated browser dataset, without changing the host clock.
        const start=Date.parse(new Date(Date.now()-86400000).toISOString().slice(0,10)+'T08:00:00Z');
        const instance='browser-yesterday-fixture';
        const fixtureAuth=createStaffAccess(fixture.settings,{runtimeInstanceId:instance,now:()=>start});
        const {shiftAction}=await import('../src/server/shifts/service');
        for(const employee of [credentials.processing!,credentials.admin!]){
          const session=await fixtureAuth.login({login:employee.login,password:employee.password});
          shiftAction(fixture.settings,instance,session.token,{action:'start',expectedVersion:0,commandId:randomUUID()},start);
        }
      }
      if(scope==='timesheets'||options.some(arg=>arg.includes('timesheets.spec'))){
        const {seedTimesheetHistory}=await import('../tests/support/timesheet-history');
        seedTimesheetHistory(fixture.settings,credentials);
      }
      if(amendments){
        const {seedAmendmentOrder}=await import('../tests/support/amendment-order');
        // The suite runs on a shifted test clock, so it does not depend on the hour it starts.
        const offset=await seedAmendmentOrder(fixture.settings,credentials);
        fs.writeFileSync(path.join(fixture.root,'workday-time'),'offset:'+offset,{mode:0o600});
      }
      const secretsFile=path.join(fixture.root,'browser-fixtures.json');
      fs.writeFileSync(secretsFile,JSON.stringify(credentials),{mode:0o600,flag:'wx'});
      child=spawn(process.execPath,[path.resolve('node_modules/@playwright/test/cli.js'),'test',`--project=${project}`,...files,...options],{
        cwd:process.cwd(),stdio:'inherit',env:{...process.env,...mailbox?.env,RS_DATA_ROOT:fixture.root,RS_E2E_SECRETS_FILE:secretsFile,RS_BROWSER_PROJECT:project,RS_BROWSER_SCOPE:scope,...(workday||shiftPlan||shiftControl||historicalCost||margin||qualityReport||register||amendments?{RS_WORKDAY_TEST_CLOCK:"1"}:{})},
      });
      const code=await new Promise<number>((resolve,reject)=>{child!.once('error',reject);child!.once('exit',value=>resolve(value??1));});
      const reportPath=path.resolve(`test-results/browser-results-${project}-${scope}${suffix}.json`);
      let statistics:unknown=null;
      try{statistics=JSON.parse(fs.readFileSync(reportPath,'utf8')).stats;}catch{/* An incomplete runner still reports its failure. */}
      results.push({project,scope,exitCode:code,statistics});
      if(code!==0)process.exitCode=1;
      child=undefined;
    }finally{mailbox?.stop();fixture.cleanup();}
  }
}finally{
  process.removeListener('SIGINT',stop);process.removeListener('SIGTERM',stop);
  if(interrupted)process.exitCode=1;
  fs.mkdirSync('test-results',{recursive:true});
  fs.writeFileSync(`test-results/browser-run-summary${suffix}.json`,JSON.stringify({interrupted,results},null,2)+'\n');
}
