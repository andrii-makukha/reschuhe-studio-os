import { randomBytes, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createAccessTestRoot } from '../support/access-test-root';
import { createStaffAccess } from '../../src/server/staff-access/staff-access-service';
import { shiftAction } from '../../src/server/shifts/service';
import { dayBounds } from '../../src/server/shifts/ledger';
import { openAccessDatabase } from '../../src/server/database/access-database';
import type { ShiftAction, ShiftView } from '../../src/shifts/shift-contract';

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
