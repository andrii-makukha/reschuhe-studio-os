import 'server-only';
import { many, one, type Sqlite } from '../customer-workspace/customer-repository';
import { stateAfter, type ShiftInterval, type ShiftDay, type ShiftMember, type ShiftView } from '@/shifts/shift-contract';
import { attendanceFacts, effectiveHead, shiftFacts, targetOf, totalsAt, type AttendanceFact } from './effective-ledger';
import { fail } from '../processing/lot-request';

import { generalDay, generalHead, generalTeamDay } from './general-work';
import { controlView } from './control';
import { arbzgIssues } from '@/shifts/control-contract';
import { readSetting } from '../settings/settings-store';

export { berlinDate } from '@/shifts/berlin-calendar';
import { berlinDate, berlinDayBounds } from '@/shifts/berlin-calendar';
export function dayBounds(date: string) {
  try { return berlinDayBounds(date); } catch { return fail('INVALID_INPUT'); }
}
export const shiftHead = effectiveHead;
export function daySummary(db: Sqlite, employee: string, date: string, now: number): ShiftDay {
  const [from, until] = dayBounds(date), to=Math.min(until,now);
  const effective='SELECT * FROM ('+attendanceFacts+')';
  const previous=one<AttendanceFact>(db,effective+' WHERE at<? ORDER BY version DESC,position DESC LIMIT 1',employee,from);
  const rows=many<AttendanceFact>(db,effective+' WHERE at>=? AND at<? AND at<=? ORDER BY version,position',employee,from,until,now);
  const fact=rows.at(-1)??previous;
  const hasNext=!!fact && !!one(db,'SELECT 1 FROM effective_shift_marks WHERE employee_id=? AND (version,position)>(?,?) LIMIT 1',employee,fact.version,fact.position);
  const {shiftKeys,...summary}=attendanceSlice(previous,rows,from,to,hasNext);
  const shifts=Array.from(shiftKeys).sort((a,b)=>a-b).map(first=>targetOf(shiftFacts(db,employee,first))!);
  // Clip service and rework sessions to the employee's effective working intervals.
  // Old service records can predate attendance tracking.
  let orderMs = 0;
  if (summary.workMs > 0) {
    const treatments = many<{start:number;end:number}>(db,`SELECT t.occurred_at start, coalesce(n.occurred_at, ?) end
      FROM treatment_events t LEFT JOIN treatment_events n ON n.root_id=t.root_id AND n.part=t.part
        AND n.line_id=t.line_id AND n.version=t.version+1
      WHERE t.worker_id=? AND t.kind IN ('start','resume') AND t.occurred_at<?
        AND (n.occurred_at IS NULL OR n.occurred_at>?)`,to,employee,to,from);
    for (const interval of summary.intervals) {
      if (interval.state !== 'working') continue;
      for (const session of treatments) {
        orderMs += Math.max(0, Math.min(interval.to, session.end) - Math.max(interval.from, session.start));
      }
    }
  }
  return {date,...summary,shifts,orderMs,general:generalDay(db,employee,from,to)};
}
/** Shared projection for a calendar day in the journal and in a period. */
export function attendanceSlice(previous: AttendanceFact | undefined, rows: AttendanceFact[], from: number, to: number, hasNext: boolean) {
  const intervals: ShiftInterval[] = [];
  const shiftKeys = new Set<number>();
  let fact = previous, workMs = 0, breakMs = 0;
  function add(end: number, open: boolean) {
    if (!fact) return;
    const state = stateAfter(fact.action), start = Math.max(from, fact.at);
    if (state === 'off' || end < start || (end === start && !open)) return;
    shiftKeys.add(fact.first);
    intervals.push({state, from:start, to:end, open});
    if (state === 'working') workMs += end-start;
    else breakMs += end-start;
  }
  for (const next of rows) {
    shiftKeys.add(next.first);
    add(next.at, false);
    fact = next;
  }
  const open = !!fact && stateAfter(fact.action) !== 'off' && !hasNext;
  if (to >= from) add(to, open);
  return {workMs, breakMs, intervals, open, shiftKeys};
}
type OpenShiftMember = ShiftMember & { state: Exclude<ShiftMember['state'], 'off'> };
export function teamNow(db: Sqlite): OpenShiftMember[] {
  const members=many<OpenShiftMember & {first:number}>(db,`SELECT a.id,a.display_name name,a.active,h.first,
    CASE h.action WHEN 'break' THEN 'onBreak' ELSE 'working' END state,first.at start,h.at since
    FROM employee_accounts a JOIN effective_shift_marks h ON h.employee_id=a.id
      AND (h.version,h.position)=(SELECT version,position FROM effective_shift_marks WHERE employee_id=a.id ORDER BY version DESC,position DESC LIMIT 1)
    JOIN effective_shift_marks first ON first.employee_id=h.employee_id AND first.first=h.first AND first.action='start'
    WHERE h.action<>'end' ORDER BY h.action='break',a.display_name,a.id`);
  return members.map(({first,...member})=>member.active?member:{...member,correctionTarget:targetOf(shiftFacts(db,member.id,first))!});
}
export function shiftView(db: Sqlite, employee: string, date: string, now: number, team: boolean): ShiftView {
  const head=shiftHead(db,employee), state=stateAfter(head?.action);
  const events=head?shiftFacts(db,employee,head.first):[];
  const {workMs,breakMs}=totalsAt(events,head?.action==='end'?head.at:Math.max(now,head?.at??now));
  const [from,until]=dayBounds(date), day=daySummary(db,employee,date,now);
  const limits={break6:readSetting(db,'arbzg.break-after-6h') as number,break9:readSetting(db,'arbzg.break-after-9h') as number,dailyHours:readSetting(db,'arbzg.daily-warning-hours') as number};
  return {control:{...controlView(db,employee,now),arbzg:arbzgIssues(day.workMs,day.breakMs,limits)},general:generalHead(db,employee),generalTeam:team?generalTeamDay(db,from,Math.min(until,now)):null,observedAt:now,today:berlinDate(now),version:head?.version??0,state,start:events[0]?.at??null,
    since:head?.at??null,workMs,breakMs,day,team:team?teamNow(db):null};
}
