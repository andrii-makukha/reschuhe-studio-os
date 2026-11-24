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

export function shiftAction(settings:DataSettings,runtimeInstanceId:string,token:string,input:Input,clock?:number) {
  const read=input.action==='view', connection=read?openReadonlyAccessDatabase(settings):openAccessDatabase(settings);
  try {
    const db=connection.sqlite;
    const transaction=db.transaction(()=>{
      const now=clock??Date.now();
      const auth=createStaffAccess(settings,{runtimeInstanceId,now:()=>now});
      const actor=auth.authorizeInTransaction(db,connection.environment.datasetId,token,'shifts:self').employeeId;
      if (read) {
        keys(input,['action','date','team']);
        if (input.team!==undefined && typeof input.team!=='boolean') return fail('INVALID_INPUT');
        if (input.team===true) auth.authorizeInTransaction(db,connection.environment.datasetId,token,'shifts:team');
        const today=berlinDate(now), date=input.date===undefined ? today : input.date;
        if (typeof date!=='string'||date>today) return fail('INVALID_INPUT');
        return shiftView(db,actor,date,now,input.team===true);
      }
      if (input.action==='general') return recordGeneral(db,actor,input,now);
      keys(input,['action','expectedVersion','commandId']);
      const {commandId,expectedVersion}=input, action=input.action as ShiftAction;
      if (!shiftActions.includes(action)||typeof commandId!=='string'||!uuid.test(commandId)||typeof expectedVersion!=='number'||
        !Number.isSafeInteger(expectedVersion)||expectedVersion<0||expectedVersion>=Number.MAX_SAFE_INTEGER) return fail('INVALID_INPUT');
      const prior=one<ShiftReceipt>(db,'SELECT kind action,version,command_id commandId,occurred_at at FROM shift_events WHERE employee_id=? AND command_id=?',actor,commandId);
      if (prior) return prior.action===action && prior.version===expectedVersion+1 ? prior : fail('CONFLICT');
      const head=shiftHead(db,actor);
      if ((head?.version??0)!==expectedVersion||!canRecord(stateAfter(head?.action),action)) return fail('CONFLICT');
      if (now<(head?.at??0) || one(db,'SELECT 1 FROM treatment_events WHERE worker_id=? AND occurred_at>? LIMIT 1',actor,now)) return fail('CLOCK_CONFLICT');
      if ((action==='break'||action==='end') && one(db,'SELECT 1 FROM treatment_events t WHERE t.worker_id=? AND '+openTreatmentPredicate+' LIMIT 1',actor)) return fail('ACTIVE_SERVICE');
      const general=generalHead(db,actor);
      if (now<general.at) return fail('CLOCK_CONFLICT');
      const version=expectedVersion+1;
      run(db,'INSERT INTO shift_events(employee_id,version,shift_start,kind,occurred_at,command_id) VALUES(?,?,?,?,?,?)',actor,version,action==='start'?version:head!.first,action,now,commandId);
      return {action,version,commandId,at:now} satisfies ShiftReceipt;
    });
    return read?transaction.deferred():transaction.immediate();
  } finally {connection.close();}
}
