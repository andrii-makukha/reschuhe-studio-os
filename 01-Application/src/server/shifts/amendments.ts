import 'server-only';
import { generalOverlap } from './general-work';
import type { ShiftCorrection, CorrectionPreview } from '@/shifts/corrections-contract';
import { recordedBreaks, type AttendanceMark, type ShiftBreak, type ShiftEdit } from '@/shifts/amendment-contract';
import { one, many, type Sqlite } from '../customer-workspace/customer-repository';
import { fail, keys, type Input } from '../processing/lot-request';
import { berlinDate, dayBounds } from './ledger';
import { effectiveHead, shiftFacts, targetOf, totalsAt } from './effective-ledger';

export function parseEdit(raw:unknown):ShiftEdit {
  if(!raw||typeof raw!=='object'||Array.isArray(raw))return fail('INVALID_INPUT');
  const value=raw as Input;
  const minute=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=Date.UTC(2000,0,1)-86400000&&v<Date.UTC(2200,0,1)?v:fail('INVALID_INPUT');
  const position=(v:unknown)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0?v:fail('INVALID_INPUT');
  if(value.kind==='arrival'){keys(value,['kind','at']);return {kind:'arrival',at:minute(value.at)};}
  if(value.kind==='remove-break'){keys(value,['kind','index']);return {kind:'remove-break',index:position(value.index)};}
  if(value.kind!=='break')return fail('INVALID_INPUT');
  keys(value,['kind','index','from','to']);
  return {kind:'break',index:value.index===null?null:position(value.index),from:minute(value.from),to:value.to===null?null:minute(value.to)};
}
export interface AmendmentTarget {first:number;last:number;revision:number;date:string;edit:ShiftEdit;employee?:string}
export interface AmendmentPreview extends CorrectionPreview {afterMarks:AttendanceMark[]; edit:ShiftEdit}
function assertNoWork(db:Sqlite,employee:string,from:number,to:number|null) {
  if(to!==null&&from>=to)return;
  const overlap=one(db,`SELECT 1 FROM treatment_events t LEFT JOIN treatment_events n
    ON n.root_id=t.root_id AND n.part=t.part AND n.line_id=t.line_id AND n.version=t.version+1
    WHERE t.worker_id=? AND t.kind IN ('start','resume') AND t.occurred_at<coalesce(?,8640000000000000)
    AND (n.occurred_at IS NULL OR (n.occurred_at>t.occurred_at AND n.occurred_at>?)) LIMIT 1`,employee,to,from);
  if(overlap || generalOverlap(db,employee,from,to))return fail('SERVICE_OVERLAP');
}
export function amendmentPreview(db:Sqlite,employee:string,target:AmendmentTarget,now:number):AmendmentPreview {
  const facts=shiftFacts(db,employee,target.first), current=targetOf(facts);
  if(!current||current.last!==target.last||current.revision!==target.revision)return fail('CONFLICT');
  if(effectiveHead(db,employee)!.at>now)return fail('CLOCK_CONFLICT');
  const [lo,hi]=dayBounds(target.date),limit=current.end??now;
  if(current.start>=hi||limit<lo||target.date>berlinDate(now))return fail('INVALID_INPUT');
  const marks=facts.map(({action,at})=>({action,at}));
  let arrival=current.start;
  const breaks=recordedBreaks(marks);
  const edit=target.edit;
  if(edit.kind==='arrival'){
    arrival=edit.at;
    const previous=one<{at:number}>(db,"SELECT at FROM effective_shift_marks WHERE employee_id=? AND first<? AND action='end' ORDER BY first DESC LIMIT 1",employee,current.first);
    if(previous&&arrival<previous.at)return fail('SHIFT_OVERLAP');
    if(arrival%60000!==0||arrival===current.start||arrival>limit)return fail('INVALID_INTERVAL');
  } else {
    const index=edit.index;
    const old=index===null?undefined:breaks[index];
    if(index!==null&&!old)return fail('CONFLICT');
    if(edit.kind==='remove-break')breaks.splice(edit.index,1);
    else {
      if((edit.from%60000!==0&&edit.from!==old?.from)||(edit.to!==null&&edit.to%60000!==0&&edit.to!==old?.to))return fail('INVALID_INTERVAL');
      if(edit.to===null&&current.end!==null)return fail('INVALID_INTERVAL');
      const resumed=edit.to!==null&&!(old&&!old.resumed&&edit.to===current.end);
      const replacement:ShiftBreak={from:edit.from,to:edit.to,resumed};
      if(index===null)breaks.push(replacement);else breaks[index]=replacement;
    }
  }
  breaks.sort((a,b)=>a.from-b.from);
  const afterMarks:AttendanceMark[]=[{action:'start',at:arrival}];
  let last=arrival;
  for(const pause of breaks){
    const stop=pause.to??now;
    if(pause.from<last||pause.from<arrival||pause.from>limit||stop>limit||stop<pause.from||
      (stop===pause.from&&pause.to!==null&&edit.kind==='break'&&edit.from===pause.from)||
      (pause.to===null&&pause!==breaks.at(-1)))return fail('INVALID_INTERVAL');
    afterMarks.push({action:'break',at:pause.from});
    if(pause.resumed&&pause.to!==null)afterMarks.push({action:'resume',at:pause.to});
    last=stop;
  }
  if(current.end!==null)afterMarks.push({action:'end',at:current.end});
  if(JSON.stringify(afterMarks)===JSON.stringify(marks))return fail('INVALID_INTERVAL');
  if(arrival>current.start)assertNoWork(db,employee,current.start,arrival);
  for(const pause of breaks)assertNoWork(db,employee,pause.from,pause.to);
  return {marks,afterMarks,edit,before:totalsAt(marks,limit),after:totalsAt(afterMarks,limit),oldEnd:current.end,at:now};
}
export function nextCorrectionId(db:Sqlite):number {
  return one<{id:number}>(db,'SELECT 1+max(coalesce((SELECT max(id) FROM shift_corrections),0),coalesce((SELECT max(id) FROM shift_amendments),0)) id')!.id;
}
export interface AmendmentRow {
 id:number;employee_id:string;requested_by:string;shift_start:number;last_version:number;prior_revision:number;reference_date:string;
 edit_json:string;before_json:string;after_json:string;reason:string;requested_at:number;
}
export function amendmentList(db:Sqlite,actor:string,team:boolean,history:boolean,cursor:number):ShiftCorrection[] {
 const scope=team?'':' AND a.employee_id=?';
 const rows=many<AmendmentRow & {employee:string;requester:string;status:'approved'|'rejected'|null;reviewer:string|null;note:string|null;decided:number|null;selfReview:number|null}>(db,`
   SELECT a.*,e.display_name employee,q.display_name requester,d.result status,m.display_name reviewer,d.note,d.decided_at decided,d.self_review selfReview
   FROM shift_amendments a JOIN employee_accounts e ON e.id=a.employee_id JOIN employee_accounts q ON q.id=a.requested_by
   LEFT JOIN shift_amendment_decisions d ON d.request_id=a.id LEFT JOIN employee_accounts m ON m.id=d.actor_id
   WHERE a.id<? ${scope} AND d.request_id IS ${history?'NOT ':''}NULL ORDER BY a.id DESC LIMIT 21`,cursor,...(team?[]:[actor]));
 return rows.map(r=>{
   const marks:AttendanceMark[]=JSON.parse(r.before_json), afterMarks:AttendanceMark[]=JSON.parse(r.after_json),edit:ShiftEdit=JSON.parse(r.edit_json);
   const oldEnd=marks.at(-1)!.action==='end'?marks.at(-1)!.at:null, until=oldEnd??r.requested_at;
   return {id:r.id,referenceDate:r.reference_date,employee:r.employee,requester:r.requester,marks,start:marks[0]!.at,oldEnd,proposedEnd:until,
     reason:r.reason,requestedAt:r.requested_at,before:totalsAt(marks,until),after:totalsAt(afterMarks,until),status:r.status??'pending',reviewer:r.reviewer,
     decisionNote:r.note,decidedAt:r.decided,selfReview:r.selfReview===1,needsSelfConfirmation:actor===r.requested_by||actor===r.employee_id,amendment:{edit,afterMarks}};
 });
}
