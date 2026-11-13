import 'server-only';
import { many, one, type Sqlite } from '../customer-workspace/customer-repository';
import { stateAfter, type ShiftInterval, type ShiftDay, type ShiftMember, type ShiftView } from '@/shifts/shift-contract';
import { attendanceFacts, effectiveHead, shiftFacts, targetOf, totalsAt, type AttendanceFact } from './effective-ledger';
import { fail } from '../processing/lot-request';

export { berlinDate } from '@/shifts/berlin-calendar';
import { berlinDate, berlinDayBounds } from '@/shifts/berlin-calendar';
export function dayBounds(date: string) {
  try { return berlinDayBounds(date); } catch { return fail('INVALID_INPUT'); }
}
export const shiftHead = effectiveHead;
export function daySummary(db: Sqlite, employee: string, date: string, now: number): ShiftDay {
  const [from, until] = dayBounds(date), to=Math.min(until,now);
  const effective='SELECT * FROM ('+attendanceFacts+')';
  const previous=one<AttendanceFact>(db,effective+' WHERE at<? ORDER BY version DESC LIMIT 1',employee,from);
  const rows=many<AttendanceFact>(db,effective+' WHERE at>=? AND at<? AND at<=? ORDER BY version',employee,from,until,now);
  const intervals:ShiftInterval[]=[];
  const shiftKeys=new Set<number>();
  let fact=previous, workMs=0, breakMs=0;
  function add(end:number,open:boolean) {
    if (!fact) return;
    const state=stateAfter(fact.action), start=Math.max(from,fact.at);
    if (state==='off' || end<start || (end===start&&!open)) return;
    shiftKeys.add(fact.first);
    intervals.push({state,from:start,to:end,open});
    if (state==='working') workMs+=end-start; else breakMs+=end-start;
  }
  for (const next of rows) { shiftKeys.add(next.first); add(next.at,false); fact=next; }
  // A past day's slice can still belong to a forgotten, unclosed interval. Look for its actual successor.
  const open=!!fact && stateAfter(fact.action)!=='off' && !one(db,'SELECT 1 FROM shift_events WHERE employee_id=? AND version=?',employee,fact.version+1);
  if (to>=from) add(to,open);
  const shifts=Array.from(shiftKeys).sort((a,b)=>a-b).map(first=>targetOf(shiftFacts(db,employee,first))!);
  return {date,workMs,breakMs,intervals,open,shifts};
}
function teamNow(db: Sqlite): ShiftMember[] {
  const members=many<ShiftMember & {first:number}>(db,`SELECT a.id,a.display_name name,a.active,h.shift_start first,
    CASE h.kind WHEN 'break' THEN 'onBreak' ELSE 'working' END state,first.occurred_at start,h.occurred_at since
    FROM employee_accounts a JOIN shift_events h ON h.employee_id=a.id
      AND h.version=(SELECT max(version) FROM shift_events WHERE employee_id=a.id)
    JOIN shift_events first ON first.employee_id=h.employee_id AND first.version=h.shift_start
    WHERE h.kind<>'end' ORDER BY h.kind='break',a.display_name,a.id`);
  return members.map(({first,...member})=>member.active?member:{...member,correctionTarget:targetOf(shiftFacts(db,member.id,first))!});
}
export function shiftView(db: Sqlite, employee: string, date: string, now: number, team: boolean): ShiftView {
  const head=shiftHead(db,employee), state=stateAfter(head?.action);
  const events=head?shiftFacts(db,employee,head.first):[];
  const {workMs,breakMs}=totalsAt(events,head?.action==='end'?head.at:Math.max(now,head?.at??now));
  return {observedAt:now,today:berlinDate(now),version:head?.version??0,state,start:events[0]?.at??null,
    since:head?.at??null,workMs,breakMs,day:daySummary(db,employee,date,now),team:team?teamNow(db):null};
}
