import 'server-only';
import { generalCategories, type GeneralCategory, type GeneralState } from '@/shifts/shift-contract';
import { many, one, run, type Sqlite } from '../customer-workspace/customer-repository';
import { fail, keys, uuid, type Input } from '../processing/lot-request';
import { openTreatmentPredicate } from '../processing/treatment-schema';
import { effectiveHead } from './effective-ledger';

export function generalHead(db:Sqlite, employee:string):GeneralState {
  return one<GeneralState>(db,'SELECT version,category,at FROM general_work_events WHERE employee_id=? ORDER BY version DESC LIMIT 1',employee)
    ?? {version:0,category:null,at:0};
}
export function recordGeneral(db:Sqlite, employee:string, input:Input, now:number) {
  keys(input,['action','category','expectedVersion','shiftVersion','commandId']);
  const {category,expectedVersion,shiftVersion,commandId}=input;
  if ((category!==null && !generalCategories.some(value=>value===category)) || typeof commandId!=='string' || !uuid.test(commandId) ||
    typeof expectedVersion!=='number' || !Number.isSafeInteger(expectedVersion) || expectedVersion<0 ||
    typeof shiftVersion!=='number' || !Number.isSafeInteger(shiftVersion) || shiftVersion<1) return fail('INVALID_INPUT');
  const version=expectedVersion+1;
  const prior=one<GeneralState & {shift_version:number}>(db,'SELECT version,shift_version,category,at FROM general_work_events WHERE employee_id=? AND command_id=?',employee,commandId);
  if (prior) {
    if (prior.version!==version || prior.shift_version!==shiftVersion || prior.category!==category) return fail('CONFLICT');
    return {action:'general',commandId,version,at:prior.at};
  }
  const shift=effectiveHead(db,employee);
  if (!shift || !['start','resume'].includes(shift.action)) return fail('SHIFT_REQUIRED');
  const last=generalHead(db,employee);
  if (last.version!==expectedVersion || shift.version!==shiftVersion || last.category===category) return fail('CONFLICT');
  if (now<Math.max(last.at,shift.at) || one(db,'SELECT 1 FROM treatment_events WHERE worker_id=? AND occurred_at>? LIMIT 1',employee,now)) return fail('CLOCK_CONFLICT');
  if (one(db,'SELECT 1 FROM treatment_events t WHERE t.worker_id=? AND '+openTreatmentPredicate+' LIMIT 1',employee)) return fail('ACTIVE_SERVICE');
  run(db,'INSERT INTO general_work_events(employee_id,version,shift_version,category,at,command_id) VALUES(?,?,?,?,?,?)',
    employee,version,shiftVersion,category as GeneralCategory|null,now,commandId);
  return {action:'general',commandId,version,at:now};
}
export function generalOverlap(db:Sqlite, employee:string, from:number, to:number|null) {
  return one(db,`SELECT 1 FROM general_work_intervals WHERE employee_id=? AND start<coalesce(?,8640000000000000)
    AND (end IS NULL OR (end>start AND end>?)) LIMIT 1`,employee,to,from);
}
export function generalDay(db:Sqlite, employee:string, from:number, to:number) {
  return many<{category:GeneralCategory;ms:number}>(db,`SELECT category,sum(min(coalesce(end,?),?)-max(start,?)) ms
    FROM general_work_intervals WHERE employee_id=? AND start<? AND coalesce(end,?)>? GROUP BY category ORDER BY category`,
    to,to,from,employee,to,to,from);
}
export function generalTeamDay(db:Sqlite, from:number, to:number) {
  return many<{id:string;name:string;category:GeneralCategory;ms:number}>(db,`SELECT a.id,a.display_name name,i.category,
    sum(min(coalesce(i.end,?),?)-max(i.start,?)) ms FROM general_work_intervals i JOIN employee_accounts a ON a.id=i.employee_id
    WHERE i.start<? AND coalesce(i.end,?)>? GROUP BY a.id,i.category ORDER BY name,a.id,i.category`,to,to,from,to,to,from);
}
