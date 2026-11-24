import 'server-only';
import { generalHead, generalOverlap } from './general-work';
import { createHash, randomUUID } from 'node:crypto';
import type { CorrectionPage, CorrectionPreview, CorrectionReceipt, ShiftCorrection } from '@/shifts/corrections-contract';
import { berlinWallTime } from '@/shifts/corrections-contract';
import type { AccessPermission } from '@/staff-access/access-contract';
import type { DataSettings } from '../config/data-settings';
import { openAccessDatabase, openReadonlyAccessDatabase } from '../database/access-database';
import { one, run, type Sqlite } from '../customer-workspace/customer-repository';
import { fail, keys, uuid, type Input } from '../processing/lot-request';
import { createStaffAccess } from '../staff-access/staff-access-service';
import { berlinDate, dayBounds } from './ledger';
import { amendmentList, amendmentPreview, nextCorrectionId, parseEdit, type AmendmentRow, type AmendmentTarget } from './amendments';
import { endRequestMarks, effectiveHead, shiftFacts, targetOf, totalsAt } from './effective-ledger';

interface RequestRow {
  id:number; employee_id:string; requested_by:string; shift_start:number; last_version:number; prior_revision:number;
  reference_date:string; start_at:number; old_end:number|null; proposed_end:number; reason:string; requested_at:number;
  before_work:number; before_break:number; after_work:number; after_break:number;
}
interface Target { first:number; last:number; revision:number; at:number; date:string; employee?:string }
const integer=(v:unknown,min=0):number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min?v:fail('INVALID_INPUT');
function readTarget(raw:unknown):Target|AmendmentTarget {
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return fail('INVALID_INPUT');
  const t=raw as Input;keys(t,['first','last','revision','date','employee',Object.hasOwn(t,'edit')?'edit':'at']);
  if(typeof t.date!=='string')return fail('INVALID_INPUT');
  dayBounds(t.date);
  if(t.employee!==undefined&&(typeof t.employee!=='string'||!uuid.test(t.employee)))return fail('INVALID_INPUT');
  const base={first:integer(t.first,1),last:integer(t.last,1),revision:integer(t.revision),date:t.date,employee:t.employee as string|undefined};
  if(Object.hasOwn(t,'edit'))return {...base,edit:parseEdit(t.edit)};
  const at=integer(t.at);
  if(at>Date.UTC(2200,0,1)||at%60000!==0)return fail('INVALID_END');
  return {...base,at};
}
function message(value:unknown,required:boolean) {
  if(typeof value!=='string'||value.length>600)return fail('INVALID_INPUT');
  const text=value.trim();
  if((required&&!text)||/[\p{Cc}\p{Cs}]/u.test(text.replaceAll('\n','')))return fail('INVALID_INPUT');
  return text;
}
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
function proposal(db:Sqlite,employee:string,t:Target,now:number):CorrectionPreview {
  const events=shiftFacts(db,employee,t.first), target=targetOf(events);
  if(!target||target.last!==t.last||target.revision!==t.revision)return fail('CONFLICT');
  if(effectiveHead(db,employee)!.at>now)return fail('CLOCK_CONFLICT');
  const at=t.at, current=target.end??now, [dayStart,dayEnd]=dayBounds(t.date);
  if(target.start>=dayEnd||current<dayStart||t.date>berlinDate(now))return fail('INVALID_INPUT');
  if(at>now || at<target.earliestEnd || (target.end!==null&&berlinWallTime(at)===berlinWallTime(target.end)&&
    Math.abs(at-target.end)<60000))return fail('INVALID_END');
  const next=one<{at:number}>(db,"SELECT at FROM effective_shift_marks WHERE employee_id=? AND first>? AND action='start' ORDER BY first LIMIT 1",employee,t.first);
  if(next&&at>next.at)return fail('SHIFT_OVERLAP');
  // An approved clock-out also ends the current general activity at that instant.
  // A correction must preserve all completed activities and the start of the current one.
  if (target.end===null) {
    if (at<generalHead(db,employee).at)return fail('SERVICE_OVERLAP');
  } else if (at<current && generalOverlap(db,employee,at,current))return fail('SERVICE_OVERLAP');
  const lastInterval=events[target.end===null?events.length-1:events.length-2]!;
  if(lastInterval.action!=='break' && at<current && one(db,`
    SELECT 1 FROM treatment_events t LEFT JOIN treatment_events n ON n.root_id=t.root_id AND n.part=t.part
      AND n.line_id=t.line_id AND n.version=t.version+1
    WHERE t.worker_id=? AND t.kind IN ('start','resume') AND t.occurred_at<?
      AND (n.occurred_at IS NULL OR n.occurred_at>?) LIMIT 1`,employee,current,at))return fail('SERVICE_OVERLAP');
  if (target.end===null && one(db,`SELECT 1 FROM treatment_events t WHERE t.worker_id=? AND t.kind IN ('start','resume')
    AND NOT EXISTS (SELECT 1 FROM treatment_events n WHERE n.root_id=t.root_id AND n.part=t.part AND n.line_id=t.line_id AND n.version=t.version+1) LIMIT 1`,employee))
    return fail('ACTIVE_SERVICE');
  return {before:totalsAt(events,current),after:totalsAt(events,at),at:now,oldEnd:target.end,
    marks:events.map(({action,at})=>({action,at}))};
}
function list(db:Sqlite,actor:string,team:boolean,history:boolean,cursor:number):CorrectionPage {
  const scope=team?'':' AND r.employee_id=@actor';
  const rows=db.prepare(`SELECT r.*,emp.display_name employee,req.display_name requester,
    d.result status,d.note decisionNote,d.decided_at decidedAt,manager.display_name reviewer,d.self_review selfReview
    FROM shift_corrections r JOIN employee_accounts emp ON emp.id=r.employee_id JOIN employee_accounts req ON req.id=r.requested_by
    LEFT JOIN shift_correction_decisions d ON d.request_id=r.id LEFT JOIN employee_accounts manager ON manager.id=d.actor_id
    WHERE r.id<@cursor ${scope} AND d.request_id IS ${history?'NOT ':''}NULL ORDER BY r.id DESC LIMIT 21`)
    .all({cursor,...(!team?{actor}:{})}) as (RequestRow & {employee:string;requester:string;status:ShiftCorrection['status']|null;reviewer:string|null;decisionNote:string|null;decidedAt:number|null;selfReview:number|null})[];
  const items=rows.map((r):ShiftCorrection=>{
    const marks=endRequestMarks(db,r.employee_id,r.shift_start,r.last_version,r.prior_revision,r.old_end);
    return {id:r.id,employee:r.employee,requester:r.requester,referenceDate:r.reference_date,start:r.start_at,oldEnd:r.old_end,proposedEnd:r.proposed_end,
      reason:r.reason,requestedAt:r.requested_at,before:{workMs:r.before_work,breakMs:r.before_break},after:{workMs:r.after_work,breakMs:r.after_break},
      marks,status:r.status??'pending',reviewer:r.reviewer,decisionNote:r.decisionNote,decidedAt:r.decidedAt,
      selfReview:r.selfReview===1,needsSelfConfirmation:actor===r.requested_by||actor===r.employee_id};
  });
  const combined=items.concat(amendmentList(db,actor,team,history,cursor)).sort((a,b)=>b.id-a.id);
  return {items:combined.slice(0,20),next:combined.length>20?combined[19]!.id:null};
}

export function correctionAction(settings:DataSettings,runtimeInstanceId:string,token:string,input:Input,clock?:number) {
  const action=input.action;
  const read=action==='list'||action==='preview';
  const connection=read?openReadonlyAccessDatabase(settings):openAccessDatabase(settings);
  try {
    const db=connection.sqlite;
    const execute=db.transaction(()=>{
      const now=clock??Date.now(),auth=createStaffAccess(settings,{runtimeInstanceId,now:()=>now});
      const authorize=(perm:AccessPermission)=>auth.authorizeInTransaction(db,connection.environment.datasetId,token,perm).employeeId;
      const actor=authorize('shifts:self');
      if(action==='list'){
        keys(input,['action','scope','history','before']);
        if((input.scope!=='mine'&&input.scope!=='team')||typeof input.history!=='boolean')return fail('INVALID_INPUT');
        if(input.scope==='team')authorize('shifts:review');
        return list(db,actor,input.scope==='team',input.history,input.before===undefined?Number.MAX_SAFE_INTEGER:integer(input.before,1));
      }
      if(action==='submit'||action==='preview'){
        keys(input,action==='submit'?['action','target','commandId','reason']:['action','target']);
        const target=readTarget(input.target),employee=target.employee??actor;
        if(employee!==actor)authorize('shifts:review');
        const reason=action==='submit'?message(input.reason,true):'';
        const commandId=action==='submit'?input.commandId:null;
        const fingerprint=hash([action,employee,target.first,target.last,target.revision,target.date,'edit' in target?target.edit:target.at,reason]);
        if(action==='submit'){
          if(typeof commandId!=='string'||!uuid.test(commandId))return fail('INVALID_INPUT');
          const prior=one<{id:number;fingerprint:string}>(db,'SELECT id,fingerprint FROM shift_corrections WHERE requested_by=? AND command_id=? UNION ALL SELECT id,fingerprint FROM shift_amendments WHERE requested_by=? AND command_id=?',actor,commandId,actor,commandId);
          if(prior)return prior.fingerprint===fingerprint?{id:prior.id,action,commandId}:fail('CONFLICT');
        }
        if(employee!==actor&&!one(db,'SELECT 1 FROM employee_accounts WHERE id=? AND active=0',employee))return fail('NOT_AVAILABLE');
        if(one(db,`SELECT 1 FROM shift_corrections r LEFT JOIN shift_correction_decisions d ON d.request_id=r.id
          WHERE r.employee_id=? AND r.shift_start=? AND d.request_id IS NULL UNION ALL SELECT 1 FROM shift_amendments a LEFT JOIN shift_amendment_decisions ad ON ad.request_id=a.id WHERE a.employee_id=? AND a.shift_start=? AND ad.request_id IS NULL`,employee,target.first,employee,target.first))return fail('CORRECTION_PENDING');
        if('edit' in target){
          const preview=amendmentPreview(db,employee,target,now);
          if(action==='preview')return preview;
          const id=nextCorrectionId(db);
          run(db,`INSERT INTO shift_amendments(id,employee_id,requested_by,shift_start,last_version,prior_revision,reference_date,edit_json,
            before_json,after_json,reason,requested_at,command_id,fingerprint) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
            id,employee,actor,target.first,target.last,target.revision,target.date,JSON.stringify(target.edit),JSON.stringify(preview.marks),
            JSON.stringify(preview.afterMarks),reason,now,commandId as string,fingerprint);
          return {id,action,commandId:commandId as string} satisfies CorrectionReceipt;
        }
        const preview=proposal(db,employee,target,now);
        if(action==='preview')return preview;
        const start=one<{at:number}>(db,'SELECT at FROM effective_shift_marks WHERE employee_id=? AND first=? AND action=\'start\'',employee,target.first)!.at;
        const id=Number(run(db,`INSERT INTO shift_corrections(id,employee_id,requested_by,shift_start,last_version,prior_revision,reference_date,start_at,old_end,proposed_end,
          reason,requested_at,command_id,fingerprint,before_work,before_break,after_work,after_break) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
          nextCorrectionId(db),employee,actor,target.first,target.last,target.revision,target.date,start,preview.oldEnd,target.at,reason,now,commandId as string,fingerprint,
          preview.before.workMs,preview.before.breakMs,preview.after.workMs,preview.after.breakMs).lastInsertRowid);
        return {id,action,commandId:commandId as string} satisfies CorrectionReceipt;
      }
      if(action!=='approve'&&action!=='reject')return fail('INVALID_INPUT');
      authorize('shifts:review');
      keys(input,['action','id','note','confirmSelf','commandId']);
      const id=integer(input.id,1),commandId=input.commandId;
      if(typeof commandId!=='string'||!uuid.test(commandId)||typeof input.confirmSelf!=='boolean')return fail('INVALID_INPUT');
      const note=message(input.note,action==='reject'), fingerprint=hash([action,id,note,input.confirmSelf]);
      const prior=one<{id:number;fingerprint:string}>(db,'SELECT request_id id,fingerprint FROM shift_correction_decisions WHERE actor_id=? AND command_id=? UNION ALL SELECT request_id id,fingerprint FROM shift_amendment_decisions WHERE actor_id=? AND command_id=?',actor,commandId,actor,commandId);
      if(prior)return prior.fingerprint===fingerprint?{id,action,commandId}:fail('CONFLICT');
      const amended=one<AmendmentRow>(db,'SELECT * FROM shift_amendments WHERE id=?',id);
      const end=amended?undefined:one<RequestRow>(db,'SELECT * FROM shift_corrections WHERE id=?',id);
      const r=amended??end;
      const table=amended?'shift_amendment_decisions':'shift_correction_decisions';
      if(!r||one(db,'SELECT 1 FROM '+table+' WHERE request_id=?',id))return fail('CONFLICT');
      if(now<r.requested_at)return fail('CLOCK_CONFLICT');
      const own=actor===r.requested_by||actor===r.employee_id;
      if(own&&(!input.confirmSelf||!note))return fail('SELF_REVIEW');
      if(action==='approve'){
        const bound={first:r.shift_start,last:r.last_version,revision:r.prior_revision,date:r.reference_date};
        if(amended){
          const preview=amendmentPreview(db,r.employee_id,{...bound,edit:JSON.parse(amended.edit_json)},now);
          if(JSON.stringify(preview.marks)!==amended.before_json||JSON.stringify(preview.afterMarks)!==amended.after_json)return fail('CONFLICT');
        }else if(end){
          proposal(db,r.employee_id,{...bound,at:end.proposed_end},now);
          if(end.old_end===null)run(db,"INSERT INTO shift_events(employee_id,version,shift_start,kind,occurred_at,command_id) VALUES(?,?,?,'end',?,?)",
            r.employee_id,r.last_version+1,r.shift_start,end.proposed_end,randomUUID());
        }
      }
      run(db,'INSERT INTO '+table+'(request_id,actor_id,result,note,self_review,decided_at,command_id,fingerprint) VALUES(?,?,?,?,?,?,?,?)',
        id,actor,action==='approve'?'approved':'rejected',note,own?1:0,now,commandId,fingerprint);
      return {id,action,commandId} satisfies CorrectionReceipt;
    });
    return read?execute.deferred():execute.immediate();
  } finally {connection.close();}
}
