import 'server-only';
import type { CorrectableShift } from '@/shifts/corrections-contract';
import type { ShiftFact } from '@/shifts/shift-contract';
import { many, one, type Sqlite } from '../customer-workspace/customer-repository';

export type AttendanceFact = ShiftFact & {first:number; revision:number};
// Only terminal instants can be corrected. Version order stays chronological because approval checks its two neighbours.
export const attendanceFacts = `SELECT e.version,e.shift_start first,e.kind action,coalesce(c.proposed_end,e.occurred_at) at,
  coalesce(c.id,0) revision FROM shift_events e
  LEFT JOIN shift_corrections c ON e.kind='end' AND c.id=(SELECT r.id FROM shift_corrections r
    JOIN shift_correction_decisions d ON d.request_id=r.id WHERE r.employee_id=e.employee_id
    AND r.shift_start=e.shift_start AND d.result='approved' ORDER BY r.id DESC LIMIT 1)
  WHERE e.employee_id=?`;
export function shiftFacts(db:Sqlite,employee:string,first:number) {
  return many<AttendanceFact>(db,attendanceFacts+' AND e.shift_start=? ORDER BY e.version',employee,first);
}
export function targetOf(events:AttendanceFact[]):CorrectableShift | null {
  const start=events[0],last=events.at(-1);
  if(!start||!last)return null;
  const closed=last.action==='end';
  return {first:start.first,last:last.version,start:start.at,end:closed?last.at:null,
    earliestEnd:closed?events[events.length-2]!.at:last.at,revision:last.revision};
}
export function effectiveHead(db:Sqlite,employee:string) {
  return one<AttendanceFact>(db,attendanceFacts+' ORDER BY e.version DESC LIMIT 1',employee);
}
export { correctionTotals as totalsAt } from '@/shifts/corrections-contract';
