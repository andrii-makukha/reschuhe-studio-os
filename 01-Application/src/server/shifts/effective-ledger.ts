import 'server-only';
import type { CorrectableShift } from '@/shifts/corrections-contract';
import { recordedBreaks, type AttendanceMark } from '@/shifts/amendment-contract';
import type { ShiftFact } from '@/shifts/shift-contract';
import { many, one, type Sqlite } from '../customer-workspace/customer-repository';
export type AttendanceFact = ShiftFact & {first:number; revision:number; position:number};
export const attendanceFacts='SELECT first,version,position,action,at,revision FROM effective_shift_marks WHERE employee_id=?';
export function shiftFacts(db:Sqlite,employee:string,first:number) {
  return many<AttendanceFact>(db,attendanceFacts+' AND first=? ORDER BY version,position',employee,first);
}
export function targetOf(events:AttendanceFact[]):CorrectableShift | null {
  const start=events[0],last=events.at(-1);
  if(!start||!last)return null;
  const closed=last.action==='end';
  return {first:start.first,last:last.version,start:start.at,end:closed?last.at:null,
    earliestEnd:closed?events[events.length-2]!.at:last.at,revision:last.revision,breaks:recordedBreaks(events)};
}
export function effectiveHead(db:Sqlite,employee:string) {
  return one<AttendanceFact>(db,attendanceFacts+' ORDER BY version DESC,position DESC LIMIT 1',employee);
}
export function endRequestMarks(db:Sqlite,employee:string,first:number,last:number,revision:number,oldEnd:number|null):AttendanceMark[] {
  const prior=one<{after_json:string;last_version:number}>(db,`SELECT a.after_json,a.last_version FROM shift_amendments a JOIN shift_amendment_decisions d
    ON d.request_id=a.id WHERE a.employee_id=? AND a.shift_start=? AND a.id<=? AND d.result='approved' ORDER BY a.id DESC LIMIT 1`,employee,first,revision);
  const snapshot:AttendanceMark[]=prior?JSON.parse(prior.after_json):[];
  const later=many<AttendanceMark>(db,'SELECT kind action,occurred_at at FROM shift_events WHERE employee_id=? AND shift_start=? AND version>? AND version<=? ORDER BY version',employee,first,prior?.last_version??0,last);
  const marks=snapshot.concat(later);
  if(marks.at(-1)?.action==='end'&&oldEnd!==null)marks[marks.length-1]!.at=oldEnd;
  return marks;
}
export { correctionTotals as totalsAt } from '@/shifts/corrections-contract';
