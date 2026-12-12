import { randomBytes, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createAccessTestRoot } from '../support/access-test-root';
import { createStaffAccess } from '../../src/server/staff-access/staff-access-service';
import { shiftAction } from '../../src/server/shifts/service';
import { berlinChoices } from '../../src/shifts/corrections-contract';
import type { CorrectionPage, CorrectionReceipt } from '../../src/shifts/corrections-contract';
import { correctionAction } from '../../src/server/shifts/corrections';
import { dayBounds } from '../../src/server/shifts/ledger';
import * as accessDb from '../../src/server/database/access-database';
import { openAccessDatabase } from '../../src/server/database/access-database';
import type { ShiftAction, ShiftView } from '../../src/shifts/shift-contract';

// F74 closes a shift at its planned end and never past 23:59 (owner decision 11.12.2026). These tests cover the 10.x ledger
// arithmetic (night shifts, clock changes, corrections, general work) as recorded before F74, so the automatic close is off
// here only; shift control has its own tests (shift-control.test.ts).
vi.mock('../../src/server/shifts/control', async original => ({ ...await original<typeof import('../../src/server/shifts/control')>(), closeDueShifts: () => [], dueShifts: () => [] }));

const hour=3600000,minute=60000,identity='shift-tests',pass=()=>randomBytes(24).toString('base64url');
let fixture:ReturnType<typeof createAccessTestRoot>, startTime:number;
beforeEach(()=>{fixture=createAccessTestRoot();startTime=Date.parse('2026-11-12T08:00:00Z');});
afterEach(()=>fixture.cleanup());
async function roster(t=startTime) {
  const auth=createStaffAccess(fixture.settings,{runtimeInstanceId:identity,now:()=>t,policy:{absoluteMs:48*hour,idleMs:48*hour}});
  const password=pass();await auth.bootstrapAdministrator({login:'owner',password,displayName:'TEST Leitung',roles:['Admin','Management'],locale:'de'});
  const owner=await auth.login({login:'owner',password});
  const add=async(login:string,role:'ProcessingEmployee'|'Admin')=>{
    const temp=pass(),secret=pass();const person=await auth.createEmployee(owner.token,{login,displayName:'TEST '+login,locale:'de',roles:[role],password:temp,commandId:randomUUID()});
    const first=await auth.login({login,password:temp});await auth.changeOwnPassword(first.token,{currentPassword:temp,newPassword:secret,commandId:randomUUID()});
    return {id:person.id,token:(await auth.login({login,password:secret})).token,login,password:secret};
  };
  return {owner,a:await add('master-a','ProcessingEmployee'),b:await add('master-b','ProcessingEmployee'),admin:await add('system','Admin')};
}
const operation=(token:string,body:Record<string,unknown>,time:number)=>shiftAction(fixture.settings,identity,token,body,time);
const record=(token:string,action:ShiftAction,expectedVersion:number,time:number,commandId=randomUUID())=>operation(token,{action,expectedVersion,commandId},time);
const view=(token:string,time:number,date?:string,team=false)=>operation(token,{action:'view',team,...(date?{date}:{})},time) as ShiftView;

it('parallel shifts can overlap: 20 clock minutes, 40 person-minutes; breaks and a second shift reconcile to the day',async()=>{
  const {a,b,owner,admin}=await roster();const t=startTime;
  record(a.token,'start',0,t);record(b.token,'start',0,t);
  const live=view(owner.token,t+10*minute,undefined,true);expect(live.team?.map(x=>x.name)).toEqual(['TEST master-a','TEST master-b']);
  record(a.token,'break',1,t+20*minute);record(b.token,'end',1,t+20*minute);
  expect(view(a.token,t+25*minute).workMs+view(b.token,t+25*minute).workMs).toBe(40*minute);
  expect(view(a.token,t+25*minute)).toMatchObject({breakMs:5*minute,state:'onBreak',team:null});
  expect(()=>view(a.token,t+25*minute,undefined,true)).toThrow('FORBIDDEN');
  expect(()=>view(admin.token,t+25*minute,undefined,true)).toThrow('FORBIDDEN');
  expect(()=>operation(a.token,{action:'view',employeeId:b.id},t+25*minute)).toThrow('INVALID_INPUT');
  record(a.token,'resume',2,t+30*minute);record(a.token,'end',3,t+40*minute);
  record(a.token,'start',4,t+60*minute);record(a.token,'end',5,t+65*minute);
  expect(view(a.token,t+70*minute)).toMatchObject({workMs:5*minute,breakMs:0,day:{workMs:35*minute,breakMs:10*minute,open:false}});
  expect(view(owner.token,t+70*minute,undefined,true).team).toEqual([]);
});
it('09:00–17:30 with an explicit thirty-minute break gives eight working hours, including a fresh login',async()=>{
  const {a}=await roster();const t=startTime;record(a.token,'start',0,t);
  record(a.token,'break',1,t+3.5*hour);record(a.token,'resume',2,t+4*hour);
  const next=createStaffAccess(fixture.settings,{runtimeInstanceId:'after-restart',now:()=>t+8.5*hour});
  const s=await next.login({login:a.login,password:a.password});
  const reopen=(body:Record<string,unknown>)=>shiftAction(fixture.settings,'after-restart',s.token,body,t+8.5*hour);
  expect(reopen({action:'view'})).toMatchObject({state:'working',workMs:8*hour,breakMs:30*minute});
  reopen({action:'end',expectedVersion:3,commandId:randomUUID()});
  expect(reopen({action:'view'})).toMatchObject({state:'off',day:{workMs:8*hour,breakMs:30*minute,open:false}});
});
it.each([
 ['spring','2026-03-28T22:30:00Z','2026-03-29T01:30:00Z','2026-03-28','2026-03-29',2.5,23],
 ['autumn','2026-10-24T21:30:00Z','2026-10-25T02:30:00Z','2026-10-24','2026-10-25',4.5,25],
] as const)('splits a Berlin night at midnight on the %s transition and counts elapsed instants',async(_,from,until,first,second,hours,dayHours)=>{
  const begin=Date.parse(from),end=Date.parse(until),{a}=await roster(begin);
  record(a.token,'start',0,begin);
  const unresolved=view(a.token,end,first);expect(unresolved.day).toMatchObject({workMs:30*minute,open:true});
  record(a.token,'end',1,end);
  expect(view(a.token,end,first).day).toMatchObject({workMs:30*minute,open:false});
  expect(view(a.token,end,second).day.workMs).toBe(hours*hour);
  const [lo,hi]=dayBounds(second);expect(hi-lo).toBe(dayHours*hour);
});
it('replay returns the original instant, rejects mismatched/stale commands, rollback and clock changes leave no duplicate or damaged interval',async()=>{
  const {a}=await roster(),t=startTime+1000,cmd=randomUUID();
  const receipt=record(a.token,'start',0,t,cmd);
  expect(record(a.token,'start',0,t+101,cmd)).toEqual(receipt);
  expect(()=>record(a.token,'end',1,t+101,cmd)).toThrow('CONFLICT');
  expect(()=>record(a.token,'start',0,t+102)).toThrow('CONFLICT');
  expect(()=>record(a.token,'break',1,t-1)).toThrow('CLOCK_CONFLICT');
  record(a.token,'break',1,t+minute);record(a.token,'end',2,t+3*minute);
  const current=view(a.token,t+6*minute);expect(current).toMatchObject({state:'off',workMs:minute,breakMs:2*minute,version:3});
  const c=openAccessDatabase(fixture.settings);
  try {
    expect(()=>c.sqlite.exec('UPDATE shift_events SET occurred_at=0')).toThrow('SHIFT_IMMUTABLE');
    expect(()=>c.sqlite.exec('DELETE FROM shift_events')).toThrow('SHIFT_IMMUTABLE');
    expect(()=>c.sqlite.prepare("INSERT INTO shift_events VALUES(?,4,4,'resume',?,?)").run(a.id,t+7*minute,randomUUID())).toThrow('SHIFT_TRANSITION');
    expect(c.sqlite.prepare("SELECT count(*) n FROM shift_events").get()).toEqual({n:3});
  }finally{c.close();}
  for(const date of ['2026-02-30','2026-00-01','2030-01-01','invalid'])expect(()=>view(a.token,t+6*minute,date)).toThrow('INVALID_INPUT');
});

const correct=(token:string,body:Record<string,unknown>,time:number)=>correctionAction(fixture.settings,identity,token,body,time);
function endTarget(v:ShiftView,at:number,index=0) {
  const {first,last,revision}=v.day.shifts[index]!;
  return {first,last,revision,date:v.day.date,at};
}
const submit=(token:string,target:ReturnType<typeof endTarget>,time:number,reason='TEST forgotten end')=>
  correct(token,{action:'submit',target,reason,commandId:randomUUID()},time) as CorrectionReceipt;
const decide=(id:number,action:'approve'|'reject',note='',confirmSelf=false)=>({id,action,note,confirmSelf,commandId:randomUUID()});
it('preserves the open clock until approval, applies the delta, retries once and chains a second correction without changing original events',async()=>{
  const {a,b,owner,admin}=await roster();const t=startTime,now=t+10*hour;
  record(a.token,'start',0,t);record(a.token,'break',1,t+3.5*hour);record(a.token,'resume',2,t+4*hour);
  const target=endTarget(view(a.token,now),t+8.5*hour);
  expect(correct(a.token,{action:'preview',target},now)).toMatchObject({oldEnd:null,before:{workMs:9.5*hour,breakMs:0.5*hour},after:{workMs:8*hour,breakMs:0.5*hour}});
  const request={action:'submit',target,reason:'TEST left at 17:30',commandId:randomUUID()};
  const r=correct(a.token,request,now) as CorrectionReceipt;expect(correct(a.token,request,now+10)).toEqual(r);
  expect(()=>submit(a.token,target,now)).toThrow('CORRECTION_PENDING');expect(view(a.token,now).state).toBe('working');
  expect((correct(b.token,{action:'list',scope:'mine',history:false},now) as CorrectionPage).items).toEqual([]);
  expect(()=>correct(admin.token,{action:'list',scope:'team',history:false},now)).toThrow('FORBIDDEN');
  const approval=decide(r.id,'approve');expect(()=>correct(a.token,approval,now)).toThrow('FORBIDDEN');
  const saved=correct(owner.token,approval,now+10);expect(correct(owner.token,approval,now+20)).toEqual(saved);
  expect(()=>correct(owner.token,decide(r.id,'reject','late'),now+20)).toThrow('CONFLICT');
  const closed=view(a.token,now+20);expect(closed).toMatchObject({state:'off',version:4,workMs:8*hour,breakMs:0.5*hour});
  const second=submit(a.token,endTarget(closed,t+8*hour),now+60);
  correct(owner.token,decide(second.id,'approve'),now+70);
  expect(view(a.token,now+70)).toMatchObject({state:'off',workMs:7.5*hour,day:{workMs:7.5*hour}});
  const db=openAccessDatabase(fixture.settings);
  try{
    expect(db.sqlite.prepare('SELECT occurred_at FROM shift_events WHERE version=4').get()).toEqual({occurred_at:t+8.5*hour});
    expect(db.sqlite.prepare('SELECT count(*) n FROM shift_correction_decisions').get()).toEqual({n:2});
    expect(()=>db.sqlite.exec("UPDATE shift_corrections SET reason='changed'")).toThrow('IMMUTABLE');
  }finally{db.close();}
  record(a.token,'start',4,now+80);expect(view(a.token,now+80).day.shifts).toHaveLength(2);
  const history=correct(a.token,{action:'list',scope:'mine',history:true},now+90) as CorrectionPage;
  expect(history.items.map(row=>row.status)).toEqual(['approved','approved']);expect(history.items[1]!.marks).toHaveLength(3);
});
it('rejection, stale approval, neighbouring shifts and a single-manager self-review all leave attributable outcomes',async()=>{
  const {a,owner}=await roster();const t=startTime,now=t+8*hour;
  record(a.token,'start',0,t);const target=endTarget(view(a.token,now),t+6*hour);
  const pending=submit(a.token,target,now);
  record(a.token,'end',1,now+10);
  expect(()=>correct(owner.token,decide(pending.id,'approve'),now+20)).toThrow('CONFLICT');
  correct(owner.token,decide(pending.id,'reject','Closed by worker'),now+30);
  expect(view(a.token,now+40).workMs).toBe(8*hour+10);
  record(a.token,'start',2,now+minute);record(a.token,'end',3,now+3*minute);
  expect(()=>submit(a.token,endTarget(view(a.token,now+4*minute),now+2*minute),now+4*minute)).toThrow('SHIFT_OVERLAP');
  record(owner.token,'start',0,t);record(owner.token,'end',1,now);
  const own=submit(owner.token,endTarget(view(owner.token,now),t+7*hour),now);
  expect(()=>correct(owner.token,decide(own.id,'approve'),now)).toThrow('SELF_REVIEW');
  correct(owner.token,decide(own.id,'approve','Verified sole manager entry',true),now);
  const h=correct(owner.token,{action:'list',scope:'mine',history:true},now) as CorrectionPage;
  expect(h.items[0]).toMatchObject({selfReview:true,reviewer:'TEST Leitung',requester:'TEST Leitung',decisionNote:'Verified sole manager entry'});
});
it('resolves Berlin wall times on both clock changes and splits an approved change across midnight',async()=>{
  expect(berlinChoices('2026-03-29T02:30')).toEqual([]);
  const times=berlinChoices('2026-10-25T02:30');
  expect(times.map(v=>new Date(v.at).toISOString())).toEqual(['2026-10-25T00:30:00.000Z','2026-10-25T01:30:00.000Z']);
  const t=Date.parse('2026-10-24T21:30:00Z'),now=Date.parse('2026-10-25T03:00:00Z'),{a,owner}=await roster(t);
  record(a.token,'start',0,t);
  const proposal=submit(a.token,endTarget(view(a.token,now,'2026-10-24'),times[1]!.at),now);
  correct(owner.token,decide(proposal.id,'approve'),now);
  expect(view(a.token,now,'2026-10-24').day.workMs).toBe(0.5*hour);
  expect(view(a.token,now,'2026-10-25').day.workMs).toBe(3.5*hour);
});
it('retains a disabled employee in the audit while a manager closes the verified open attendance',async()=>{
  const {owner,a,b}=await roster(),t=startTime,now=t+10*minute;record(a.token,'start',0,t);record(b.token,'start',0,t);
  const auth=createStaffAccess(fixture.settings,{runtimeInstanceId:identity,now:()=>t});
  const person=(await auth.listEmployees(owner.token)).find(p=>p.id===a.id)!;
  const open=endTarget(view(a.token,now),t+5*minute);
  expect(()=>correct(owner.token,{action:'preview',target:{...open,employee:a.id}},now)).toThrow('NOT_AVAILABLE');
  await auth.updateEmployee(owner.token,{id:a.id,displayName:person.displayName,locale:person.locale,active:false,roles:person.roles,expectedVersion:person.version,commandId:randomUUID()});
  expect(()=>view(a.token,now)).toThrow('UNAUTHENTICATED');
  expect(()=>correct(b.token,{action:'preview',target:{...open,employee:a.id}},now)).toThrow('FORBIDDEN');
  const r=correct(owner.token,{action:'submit',target:{...open,employee:a.id},reason:'Verified offboarding',commandId:randomUUID()},now) as CorrectionReceipt;
  correct(owner.token,decide(r.id,'approve','Checked with employee',true),now);
  expect(view(owner.token,now,undefined,true).team?.map(p=>p.id)).toEqual([b.id]);
  const h=correct(owner.token,{action:'list',scope:'team',history:true},now) as CorrectionPage;
  expect(h.items[0]).toMatchObject({employee:'TEST master-a',requester:'TEST Leitung',selfReview:true});
});

it('rolls back a synthetic end and its version if storing the manager decision fails, then safely accepts the original retry',async()=>{
  const {a,owner}=await roster(),t=startTime,now=t+2*hour;
  record(a.token,'start',0,t);
  const r=submit(a.token,endTarget(view(a.token,now),t+hour),now);
  const approve=decide(r.id,'approve'),open=accessDb.openAccessDatabase;
  const injected=vi.spyOn(accessDb,'openAccessDatabase').mockImplementationOnce(settings=>{
    const c=open(settings);
    c.sqlite.exec("CREATE TEMP TRIGGER fail_decision AFTER INSERT ON main.shift_correction_decisions BEGIN SELECT RAISE(ABORT,'TEST_DECISION_WRITE_FAILED'); END");
    return c;
  });
  try{expect(()=>correct(owner.token,approve,now)).toThrow('TEST_DECISION_WRITE_FAILED');}finally{injected.mockRestore();}
  expect(view(a.token,now)).toMatchObject({state:'working',version:1});
  correct(owner.token,approve,now+10);expect(view(a.token,now+10)).toMatchObject({state:'off',workMs:hour,version:2});
});

function amend(token:string,v:ShiftView,edit:import('../../src/shifts/amendment-contract').ShiftEdit,now:number){
  const {first,last,revision}=v.day.shifts[0]!;
  return correct(token,{action:'submit',target:{date:v.day.date,first,last,revision,edit},commandId:randomUUID(),reason:'TEST Zeitbuchung'},now) as CorrectionReceipt;
}
it('10.3 corrected open breaks drive roster, next clock command and end corrections while historical snapshots remain stable',async()=>{
  const {a,owner}=await roster(),t=startTime,now=t+6*hour;
  record(a.token,'start',0,t);record(a.token,'break',1,t+hour+1321);
  const apply=(edit:import('../../src/shifts/amendment-contract').ShiftEdit,when=now)=>{
    const req=amend(a.token,view(a.token,when),edit,when);
    correct(owner.token,decide(req.id,'approve'),when);
    return req.id;
  };
  apply({kind:'break',index:0,from:t+hour+1321,to:t+1.5*hour});
  expect(view(a.token,now)).toMatchObject({state:'working',since:t+1.5*hour,breakMs:.5*hour-1321,version:2});
  expect(view(owner.token,now,undefined,true).team?.[0]).toMatchObject({state:'working',since:t+1.5*hour});
  const add=apply({kind:'break',index:null,from:t+5*hour,to:null});
  expect(view(a.token,now)).toMatchObject({state:'onBreak',since:t+5*hour});
  record(a.token,'resume',2,now+minute);
  expect(view(a.token,now+minute)).toMatchObject({state:'working',version:3});
  const end=submit(a.token,endTarget(view(a.token,now+2*minute),now+minute),now+2*minute);
  correct(owner.token,decide(end.id,'approve'),now+2*minute);
  const closed=view(a.token,now+3*minute);expect(closed.state).toBe('off');
  const arrival=apply({kind:'arrival',at:t-15*minute},now+3*minute);
  apply({kind:'remove-break',index:0},now+4*minute);
  const current=view(a.token,now+4*minute);
  expect(current).toMatchObject({start:t-15*minute,since:now+minute,breakMs:61*minute,version:4});
  expect(current.day.intervals.filter(i=>i.state==='onBreak')).toHaveLength(1);
  const history=(correct(a.token,{action:'list',scope:'mine',history:true},now+5*minute) as CorrectionPage).items;
  expect(new Set(history.map(i=>i.id)).size).toBe(5);
  expect(history.find(i=>i.id===end.id)?.marks.map(m=>m.action)).toEqual(['start','break','resume','break','resume']);
  expect(history.find(i=>i.id===arrival)?.marks[0]!.at).toBe(t);
  expect(history.find(i=>i.id===add)?.amendment?.afterMarks.at(-1)?.action).toBe('break');
  const reader=openAccessDatabase(fixture.settings);
  try{expect(reader.sqlite.prepare('SELECT version,kind FROM shift_events ORDER BY version').all()).toEqual([
    {version:1,kind:'start'},{version:2,kind:'break'},{version:3,kind:'resume'},{version:4,kind:'end'}]);
  }finally{reader.close();}
});
it('10.3 immutable proposals validate adjacent shifts, crossing breaks, stale decisions and exact retries',async()=>{
  const {a,b,owner}=await roster(),t=startTime,n=t+10*hour;
  record(a.token,'start',0,t);record(a.token,'break',1,t+2*hour);record(a.token,'resume',2,t+3*hour);record(a.token,'end',3,t+4*hour);
  record(a.token,'start',4,t+5*hour);
  const v=view(a.token,n),last=v.day.shifts[1]!;
  const bad={date:v.day.date,first:last.first,last:last.last,revision:last.revision,edit:{kind:'arrival',at:t+3.5*hour}};
  expect(()=>correct(a.token,{action:'preview',target:bad},n)).toThrow('SHIFT_OVERLAP');
  expect(()=>amend(a.token,v,{kind:'break',index:null,from:t+hour,to:t+2.5*hour},n)).toThrow('INVALID_INTERVAL');
  const cmd={action:'submit',target:{...bad,edit:{kind:'arrival',at:t+4.5*hour}},commandId:randomUUID(),reason:'TEST valid'};
  const request=correct(a.token,cmd,n) as CorrectionReceipt;expect(correct(a.token,cmd,n+100)).toEqual(request);
  expect(()=>correct(a.token,{...cmd,reason:'different'},n)).toThrow('CONFLICT');
  expect(()=>correct(b.token,decide(request.id,'approve'),n)).toThrow('FORBIDDEN');
  expect(()=>correct(a.token,{action:'submit',target:{first:last.first,last:last.last,revision:0,date:v.day.date,at:n-minute},reason:'TEST end',commandId:randomUUID()},n)).toThrow('CORRECTION_PENDING');
  record(a.token,'break',5,n+minute);expect(()=>correct(owner.token,decide(request.id,'approve'),n+2*minute)).toThrow('CONFLICT');
  const reject=decide(request.id,'reject','TEST Events changed');const receipt=correct(owner.token,reject,n+2*minute);
  expect(correct(owner.token,reject,n+3*minute)).toEqual(receipt);
});
it('10.3 autumn repeated minutes, midnight slices and an approved arrival use the correct physical instant',async()=>{
  const t=Date.parse('2026-10-24T21:30:00Z'),n=Date.parse('2026-10-25T04:00:00Z'),{a,owner}=await roster(t);
  record(a.token,'start',0,t);record(a.token,'end',1,n);
  const choices=berlinChoices('2026-10-25T02:30');const req=amend(a.token,view(a.token,n),{kind:'break',index:null,from:choices[0]!.at,to:choices[1]!.at},n);
  correct(owner.token,decide(req.id,'approve'),n);
  expect(view(a.token,n,'2026-10-25').day.breakMs).toBe(hour);expect(view(a.token,n,'2026-10-24').day.workMs).toBe(30*minute);
});

it('allocates general work across Berlin midnight, switches once, and protects other staff and corrected breaks',async()=>{
  const t=Date.parse('2026-11-12T22:50:00Z'),{a,b,owner}=await roster(t);
  record(a.token,'start',0,t);record(b.token,'start',0,t);
  const cmd={action:'general',category:'cleaning',commandId:randomUUID(),expectedVersion:0,shiftVersion:1};
  const receipt=operation(a.token,cmd,t+5*minute);
  expect(operation(a.token,cmd,t+6*minute)).toEqual(receipt);
  expect(()=>operation(a.token,{...cmd,category:'other'},t+7*minute)).toThrow('CONFLICT');
  expect(()=>operation(a.token,{...cmd,commandId:randomUUID()},t+7*minute)).toThrow('CONFLICT');
  operation(a.token,{...cmd,expectedVersion:1,category:'preparation',commandId:randomUUID()},t+15*minute);
  record(a.token,'break',1,t+20*minute);record(a.token,'resume',2,t+25*minute);
  const now=t+30*minute,v=view(a.token,now);
  expect(v.general.category).toBeNull();
  expect(view(a.token,now,'2026-11-12').day.general).toEqual([{category:'cleaning',ms:5*minute}]);
  expect(v.day.general).toEqual([{category:'cleaning',ms:5*minute},{category:'preparation',ms:5*minute}]);
  expect(v.day.orderMs).toBe(0);expect(v.day.breakMs).toBe(5*minute);
  expect(view(b.token,now).day.general).toEqual([]);expect(v.generalTeam).toBeNull();
  expect(view(owner.token,now,undefined,true).generalTeam?.map(row=>row.id)).toEqual([a.id,a.id]);
  const target={...endTarget(v,t+27*minute),edit:{kind:'break',index:null,from:t+7*minute,to:t+8*minute}};
  const {at:ignored,...change}=target;void ignored;
  expect(()=>correct(a.token,{action:'preview',target:change},now)).toThrow('SERVICE_OVERLAP');
  operation(a.token,{...cmd,expectedVersion:3,shiftVersion:3,commandId:randomUUID()},now);
  const req=submit(a.token,endTarget(view(a.token,now+5*minute),now+2*minute),now+5*minute);
  correct(owner.token,decide(req.id,'approve'),now+6*minute);
  const closed=view(a.token,now+7*minute);
  expect(closed.state).toBe('off');expect(closed.general.category).toBeNull();
  expect(closed.day.general[0]).toEqual({category:'cleaning',ms:7*minute});
});
