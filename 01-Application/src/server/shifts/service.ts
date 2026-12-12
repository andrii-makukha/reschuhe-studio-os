import 'server-only';
import { shiftActions, canRecord, stateAfter, type ShiftAction, type ShiftReceipt } from '@/shifts/shift-contract';
import { createStaffAccess } from '../staff-access/staff-access-service';
import { type DataSettings } from '../config/data-settings';
import { openAccessDatabase, openReadonlyAccessDatabase } from '../database/access-database';
import { one, run } from '../customer-workspace/customer-repository';
import { fail, keys, uuid, type Input } from '../processing/lot-request';
import { openTreatmentPredicate } from '../processing/treatment-schema';
import { shiftHead, berlinDate, shiftView } from './ledger';

import { generalHead, recordGeneral } from './general-work';
import { autoClosed, closeDueShifts, decideOvertime, dueShifts, recordPlan, requestOvertime } from './control';
import { shiftAttention } from './attention';
import { reviewAction } from './review';

/** F74 reads: the full day (view), the light state for the shell (control), the leadership's rows (attention), a review. */
const readActions=['view','control','attention','review'];

/** F74: a read of shifts first closes what is due (also after the Mac was off); only then is a writing pass opened. */
function closeDueBeforeRead(settings:DataSettings,runtimeInstanceId:string,token:string,now:number) {
  const reader=openReadonlyAccessDatabase(settings);
  let needed:boolean;
  try {
    needed=reader.sqlite.transaction(()=>{
      createStaffAccess(settings,{runtimeInstanceId,now:()=>now}).authorizeInTransaction(reader.sqlite,reader.environment.datasetId,token,'shifts:self');
      return dueShifts(reader.sqlite,now).length>0;
    }).deferred();
  } finally {reader.close();}
  if (!needed) return;
  const writer=openAccessDatabase(settings);
  try {writer.sqlite.transaction(()=>closeDueShifts(writer.sqlite,now)).immediate();} finally {writer.close();}
}

const mayReview=(authorize:()=>unknown)=>{try{authorize();return true;}catch{return false;}};
export function shiftAction(settings:DataSettings,runtimeInstanceId:string,token:string,input:Input,clock?:number) {
  const read=readActions.includes(input.action as string);
  if (read) closeDueBeforeRead(settings,runtimeInstanceId,token,clock??Date.now());
  const connection=read?openReadonlyAccessDatabase(settings):openAccessDatabase(settings);
  try {
    const db=connection.sqlite;
    const transaction=db.transaction(()=>{
      const now=clock??Date.now();
      const auth=createStaffAccess(settings,{runtimeInstanceId,now:()=>now});
      const actor=auth.authorizeInTransaction(db,connection.environment.datasetId,token,'shifts:self').employeeId;
      const manager=()=>mayReview(()=>auth.authorizeInTransaction(db,connection.environment.datasetId,token,'shifts:review'));
      if (input.action==='control') {
        keys(input,['action']);
        const head=shiftHead(db,actor);
        return {version:head?.version??0,state:stateAfter(head?.action),since:head?.at??null,control:shiftView(db,actor,berlinDate(now),now,false).control};
      }
      if (input.action==='attention') {keys(input,['action']);return shiftAttention(db,actor,manager(),now);}
      if (input.action==='review'||input.action==='review-mark'||input.action==='review-close') {
        if (!read) closeDueShifts(db,now);
        return reviewAction(db,actor,manager(),input,now);
      }
      if (read) {
        keys(input,['action','date','team']);
        if (input.team!==undefined && typeof input.team!=='boolean') return fail('INVALID_INPUT');
        if (input.team===true) auth.authorizeInTransaction(db,connection.environment.datasetId,token,'shifts:team');
        const today=berlinDate(now), date=input.date===undefined ? today : input.date;
        if (typeof date!=='string'||date>today) return fail('INVALID_INPUT');
        return shiftView(db,actor,date,now,input.team===true);
      }
      // The actor's own due close is written first, so an action never continues a shift that has already ended.
      closeDueShifts(db,now,actor);
      if (input.action==='general') return recordGeneral(db,actor,input,now);
      if (input.action==='overtime') return requestOvertime(db,actor,input,now);
      if (input.action==='decide') return decideOvertime(db,actor,manager(),input,now);
      keys(input,['action','expectedVersion','commandId']);
      const {commandId,expectedVersion}=input, action=input.action as ShiftAction;
      if (!shiftActions.includes(action)||typeof commandId!=='string'||!uuid.test(commandId)||typeof expectedVersion!=='number'||
        !Number.isSafeInteger(expectedVersion)||expectedVersion<0||expectedVersion>=Number.MAX_SAFE_INTEGER) return fail('INVALID_INPUT');
      const prior=one<ShiftReceipt>(db,'SELECT kind action,version,command_id commandId,occurred_at at FROM shift_events WHERE employee_id=? AND command_id=?',actor,commandId);
      if (prior) return prior.action===action && prior.version===expectedVersion+1 ? prior : fail('CONFLICT');
      const head=shiftHead(db,actor);
      // F74 race: the system closed the shift a moment before the employee's own close. Same outcome, no error (owner 11.12.2026).
      if (action==='end' && head?.action==='end' && head.version===expectedVersion+1 && autoClosed(db,actor,head.version))
        return {action,version:head.version,commandId,at:head.at} satisfies ShiftReceipt;
      if ((head?.version??0)!==expectedVersion||!canRecord(stateAfter(head?.action),action)) return fail('CONFLICT');
      if (now<(head?.at??0) || one(db,'SELECT 1 FROM treatment_events WHERE worker_id=? AND occurred_at>? LIMIT 1',actor,now)) return fail('CLOCK_CONFLICT');
      if ((action==='break'||action==='end') && one(db,'SELECT 1 FROM treatment_events t WHERE t.worker_id=? AND '+openTreatmentPredicate+' LIMIT 1',actor)) return fail('ACTIVE_SERVICE');
      const general=generalHead(db,actor);
      if (now<general.at) return fail('CLOCK_CONFLICT');
      const version=expectedVersion+1;
      run(db,'INSERT INTO shift_events(employee_id,version,shift_start,kind,occurred_at,command_id) VALUES(?,?,?,?,?,?)',actor,version,action==='start'?version:head!.first,action,now,commandId);
      if (action==='start') recordPlan(db,actor,version,now,commandId);
      return {action,version,commandId,at:now} satisfies ShiftReceipt;
    });
    return read?transaction.deferred():transaction.immediate();
  } finally {connection.close();}
}
