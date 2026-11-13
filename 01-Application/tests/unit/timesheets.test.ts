import { randomBytes, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createAccessTestRoot } from '../support/access-test-root';
import { seedTimesheetHistory } from '../support/timesheet-history';
import { createStaffAccess } from '../../src/server/staff-access/staff-access-service';
import { timesheetAction, timesheetDownload } from '../../src/server/shifts/timesheet-service';
import { calendarPeriod, readPeriod } from '../../src/server/shifts/timesheet-ledger';
import { correctionAction } from '../../src/server/shifts/corrections';
import { daySummary } from '../../src/server/shifts/ledger';
import { openAccessDatabase } from '../../src/server/database/access-database';
import { sheetDuration, type TimesheetView } from '../../src/shifts/timesheet-contract';
import { upgradeProcessing } from '../../scripts/upgrade-processing';
import { seedVersionThreeStorage } from '../support/pricing-storage-fixture';
import { migrateToAmendmentVersion } from '../../src/server/database/application-migrations';
import { openDatabase } from '../../src/server/database/database-connection';

const now=Date.parse('2026-11-03T12:00Z'), instance='period-tests', hour=3600000;
let f:ReturnType<typeof createAccessTestRoot>;
beforeEach(()=>{f=createAccessTestRoot();});
afterEach(()=>f.cleanup());
async function roster() {
  const auth=createStaffAccess(f.settings,{runtimeInstanceId:instance,now:()=>now});
  const password=randomBytes(24).toString('hex');
  const owner=await auth.bootstrapAdministrator({login:'owner',displayName:'TEST Leitung',roles:['Admin','Management'],password,locale:'de'});
  const manager=(await auth.login({login:'owner',password})).token;
  const temp=randomBytes(22).toString('hex'),secret=randomBytes(23).toString('hex');
  const worker=await auth.createEmployee(manager,{login:'master',displayName:'TEST Мастер',roles:['ProcessingEmployee'],password:temp,locale:'ru',commandId:randomUUID()});
  const first=await auth.login({login:'master',password:temp});
  await auth.changeOwnPassword(first.token,{currentPassword:temp,newPassword:secret,commandId:randomUUID()});
  seedTimesheetHistory(f.settings,{processing:worker,reception:owner});
  return {manager,owner,worker,token:(await auth.login({login:'master',password:secret})).token};
}
const query={kind:'week',anchor:'2026-10-25'};
const call=(token:string,body:Record<string,unknown>)=>timesheetAction(f.settings,instance,token,body,now);
const view=(token:string,body:Record<string,unknown>={})=>call(token,{action:'view',...query,...body}) as Promise<TimesheetView>;
const pdf=(token:string,body:Record<string,unknown>)=>timesheetDownload(f.settings,instance,token,body,now);
it('takes exact millisecond sums from journal slices across midnight, DST, week and month boundaries',async()=>{
  const {worker,token}=await roster();
  const db=openAccessDatabase(f.settings);
  try {
    for(const [kind,totals] of [['week',[18,.75]],['month',[19.5,.75]]] as const) {
      const sheet=await view(token,{kind});
      expect(sheet.workMs).toBe(totals[0]*hour);expect(sheet.breakMs).toBe(totals[1]*hour);
      expect(sheet.days).toHaveLength(kind==='week'?7:31);
      sheet.days.forEach(d=>{const journal=daySummary(db.sqlite,worker.id,d.date,now);expect(d.intervals).toEqual(journal.intervals);expect(d.workMs).toBe(journal.workMs);expect(d.breakMs).toBe(journal.breakMs);});
    }
    const add=db.sqlite.prepare('INSERT INTO shift_events VALUES(?,?,?,?,?,?)');
    for(const [i,kind,t] of [[17,'start','2026-11-01T06:00:00.020Z'],[18,'end','2026-11-01T06:00:00.820Z'],[19,'start','2026-11-02T06:00:00.020Z'],[20,'end','2026-11-02T06:00:00.820Z']] as const)
      add.run(worker.id,i,i%2?i:i-1,kind,Date.parse(t),randomUUID());
    const sheet=await view(token,{anchor:'2026-11-03',kind:'month'});
    expect(sheetDuration(sheet.workMs)).toBe('01:30:01,600');expect(sheet.status).toBe('running');
    expect(sheet.days.filter(d=>d.workMs%1000).map(d=>d.workMs%1000)).toEqual([800,800]);
    expect(sheet.days.filter(d=>d.date>'2026-11-03').every(d=>!d.open && !d.intervals.length)).toBe(true);
  } finally {db.close();}
});
it('blocks every intersected period of an open shift, a proposal moving across midnight, and a continuing period',async()=>{
  const {worker,token,manager}=await roster();
  const open=await view(manager);
  expect(open.status).toBe('blocked');expect(open.days.at(-1)?.open).toBe(true);
  await expect(call(manager,{...query,action:'approve',digest:open.digest,version:0})).rejects.toThrow('CONFLICT');
  const req=correctionAction(f.settings,instance,token,{action:'submit',reason:'TEST moved start',commandId:randomUUID(),target:{
    first:3,last:6,revision:0,date:'2026-10-19',edit:{kind:'arrival',at:Date.parse('2026-10-18T21:30Z')},
  }},now) as {id:number};
  const prior=await view(token,{anchor:'2026-10-18'});
  expect(prior.status).toBe('blocked');expect(prior.pending.map(x=>x.id)).toEqual([req.id]);
  expect((await view(token)).pending[0]?.type).toBe('arrival');
  correctionAction(f.settings,instance,manager,{action:'reject',id:req.id,note:'TEST original stands',confirmSelf:false,commandId:randomUUID()},now);
  expect((await view(token,{anchor:'2026-10-18'})).status).toBe('ready');
  const current=await view(token,{anchor:'2026-11-03'});
  await expect(call(manager,{action:'approve',...query,anchor:'2026-11-03',employee:worker.id,version:0,digest:current.digest})).rejects.toThrow('CONFLICT');
});
it('issues one edition under competing approvals, preserves its PDF after a correction and issues a distinct revision',async()=>{
  const {worker,token,manager}=await roster(), initial=await view(token);
  const body={...query,employee:worker.id,action:'approve',digest:initial.digest,version:0};
  const [one,two]=await Promise.all([call(manager,body),call(manager,body)]);
  expect(one).toEqual(two);
  const original=await pdf(token,{action:'archive',...query,version:1,locale:'ru'});
  expect(original.bytes.toString('ascii',0,5)).toBe('%PDF-');
  await expect(call(token,body)).rejects.toThrow('FORBIDDEN');
  await expect(call(token,{action:'members'})).rejects.toThrow('FORBIDDEN');
  const req=correctionAction(f.settings,instance,token,{action:'submit',target:{first:3,last:6,revision:0,date:'2026-10-19',at:Date.parse('2026-10-19T15:45Z')},reason:'TEST end',commandId:randomUUID()},now) as {id:number};
  expect((await view(token)).status).toBe('blocked');
  correctionAction(f.settings,instance,manager,{action:'approve',id:req.id,note:'',confirmSelf:false,commandId:randomUUID()},now);
  const changed=await view(token);
  expect(changed).toMatchObject({status:'changed',workMs:18.25*hour,lastCorrection:{id:req.id,name:'TEST Leitung',requester:'TEST Мастер'}});
  await expect(call(manager,body)).rejects.toThrow('CONFLICT');
  await call(manager,{...body,version:1,digest:changed.digest});
  expect((await view(token)).history.map(x=>x.version)).toEqual([2,1]);
  expect((await pdf(token,{action:'archive',...query,version:1,locale:'ru'})).bytes).toEqual(original.bytes);
  const db=openAccessDatabase(f.settings);
  try{expect(()=>db.sqlite.exec("UPDATE timesheet_approvals SET reviewer_name='TEST'")).toThrow('IMMUTABLE');
    expect(()=>db.sqlite.exec('DELETE FROM timesheet_approvals')).toThrow('IMMUTABLE');} finally{db.close();}
});
it('rechecks a new correction while PDF layout is in progress and commits neither language on conflict',async()=>{
  const {worker,token,manager}=await roster(),before=await view(token);
  const approving=call(manager,{action:'approve',...query,employee:worker.id,version:0,digest:before.digest});
  correctionAction(f.settings,instance,token,{action:'submit',reason:'TEST concurrent change',commandId:randomUUID(),
    target:{first:3,last:6,revision:0,date:'2026-10-19',at:Date.parse('2026-10-19T15:42Z')}},now);
  await expect(approving).rejects.toThrow('CONFLICT');
  expect((await view(token)).history).toEqual([]);
  await expect(pdf(token,{action:'archive',...query,locale:'ru',version:1})).rejects.toThrow('NOT_AVAILABLE');
});
it('exports a draft at the displayed instant and scopes all reads and document downloads to the employee',async()=>{
  const {token,owner,manager}=await roster();
  const open=await view(manager,{anchor:'2026-11-03'});
  expect((await pdf(manager,{action:'draft',...query,anchor:'2026-11-03',locale:'de',asOf:open.observedAt,digest:open.digest})).filename).toContain('draft');
  await expect(pdf(manager,{action:'draft',...query,locale:'de',asOf:now+1,digest:open.digest})).rejects.toThrow('CONFLICT');
  await expect(pdf(token,{action:'archive',...query,employee:owner.id,version:1,locale:'de'})).rejects.toThrow('FORBIDDEN');
  await expect(view(token,{employee:owner.id})).rejects.toThrow('FORBIDDEN');
  expect(()=>calendarPeriod('month','2026-02-30')).toThrow('INVALID_INPUT');
  expect(calendarPeriod('week','2027-01-01')).toMatchObject({first:'2026-12-28',last:'2027-01-03'});
  expect(calendarPeriod('month','2024-02-29').dates).toHaveLength(29);
  const db=openAccessDatabase(f.settings);
  try{
    const future=readPeriod(db.sqlite,{id:owner.id,name:'TEST'},calendarPeriod('week','2026-12-01'),now);
    expect(future.days.every(d=>!d.open&&!d.workMs&&!d.breakMs)).toBe(true);
  }finally{db.close();}
});
it('upgrades a populated schema 12 after verified restore, preserves its journal and creates an empty archive',async()=>{
  const previous=createAccessTestRoot({schemaVersion:3});
  try{
    const source=await seedVersionThreeStorage(previous.settings);
    migrateToAmendmentVersion(previous.settings);
    const old=openDatabase(previous.settings);
    try {old.sqlite.prepare("INSERT INTO shift_events VALUES(?,1,1,'start',1000,?)").run(source.actorId,randomUUID());} finally{old.close();}
    expect(await upgradeProcessing(previous.settings,'test',12)).toMatchObject({schemaBefore:12,schemaAfter:13,preservedTables:51,previousRowsPreserved:true,restoredBackup:true});
    const db=openAccessDatabase(previous.settings);
    try {expect(db.sqlite.prepare('SELECT count(*) n FROM timesheet_approvals').get()).toEqual({n:0});
      expect(db.sqlite.prepare('SELECT at FROM effective_shift_marks').get()).toEqual({at:1000});}finally{db.close();}
    expect(await upgradeProcessing(previous.settings,'test',12)).toMatchObject({schemaAfter:13,result:'existing'});
  } finally{previous.cleanup();}
});
