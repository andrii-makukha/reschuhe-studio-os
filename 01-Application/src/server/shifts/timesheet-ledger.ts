import 'server-only';
import { createHash } from 'node:crypto';
import { many, one, type Sqlite } from '../customer-workspace/customer-repository';
import { fail } from '../processing/lot-request';
import { attendanceSlice, dayBounds } from './ledger';
import { attendanceFacts, effectiveHead, type AttendanceFact } from './effective-ledger';
import { timesheetControl } from './timesheet-control';
import { berlinDate } from '@/shifts/berlin-calendar';
import type { PeriodApproval, PeriodDay, PeriodKind, TimesheetFacts, TimesheetView } from '@/shifts/timesheet-contract';

export function calendarPeriod(kind: unknown, anchor: unknown) {
  if ((kind !== 'week' && kind !== 'month') || typeof anchor !== 'string') return fail('INVALID_INPUT');
  dayBounds(anchor);
  const d = new Date(anchor + 'T12:00:00Z');
  if (kind === 'week') d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7);
  else d.setUTCDate(1);
  const start = d.getTime();
  if (kind === 'week') d.setUTCDate(d.getUTCDate() + 7);
  else d.setUTCMonth(d.getUTCMonth() + 1);
  const dates: string[] = [];
  for (let t = start; t < d.getTime(); t += 86400000) {
    const iso = new Date(t).toISOString().slice(0,10);
    if (iso >= '2000-01-01' && iso <= '2199-12-31') dates.push(iso);
  }
  return {kind: kind as PeriodKind, dates, first: dates[0]!, last: dates.at(-1)!};
}
type Period = ReturnType<typeof calendarPeriod>;

interface Change {
  id: number; type: 'arrival' | 'break' | 'end'; date: string;
  begin: number; end: number; reviewer: string | null; requester: string; decided: number | null;
}
function periodChanges(db: Sqlite, employee: string, from: number, until: number, now: number) {
  // Inspect both recorded and proposed dates. A correction can move time into another week.
  return db.prepare<Record<string, number | string>, Change>(`WITH changes AS (
    SELECT r.id,'end' type,r.reference_date date,r.start_at begin,
      max(coalesce(r.old_end,CASE WHEN d.result='approved' THEN r.proposed_end ELSE @now END),r.proposed_end) end,r.requested_by,d.actor_id,d.decided_at decided
    FROM shift_corrections r LEFT JOIN shift_correction_decisions d ON d.request_id=r.id
    WHERE r.employee_id=@emp AND (d.result IS NULL OR d.result='approved')
    UNION ALL
    SELECT r.id,CASE WHEN json_extract(r.edit_json,'$.kind')='arrival' THEN 'arrival' ELSE 'break' END,
      r.reference_date,min(json_extract(r.before_json,'$[0].at'),json_extract(r.after_json,'$[0].at')),
      CASE WHEN json_extract(r.before_json,'$[#-1].action')='end' AND json_extract(r.after_json,'$[#-1].action')='end' THEN
        max(json_extract(r.before_json,'$[#-1].at'),json_extract(r.after_json,'$[#-1].at'))
      ELSE coalesce((SELECT at FROM effective_shift_marks WHERE employee_id=r.employee_id AND first=r.shift_start AND action='end'),@now) END,
      r.requested_by,d.actor_id,d.decided_at FROM shift_amendments r LEFT JOIN shift_amendment_decisions d ON d.request_id=r.id
    WHERE r.employee_id=@emp AND (d.result IS NULL OR d.result='approved'))
    SELECT c.id,type,date,begin,end,a.display_name reviewer,author.display_name requester,decided FROM changes c JOIN employee_accounts author ON author.id=c.requested_by LEFT JOIN employee_accounts a ON a.id=c.actor_id
    WHERE begin<@until AND (end>@from OR begin=end AND begin>=@from) ORDER BY c.id`).all({emp:employee, now, until, from});
}
export function readPeriod(db: Sqlite, employee: TimesheetFacts['employee'], period: Period, now: number): TimesheetView {
  const {kind, first, last, dates} = period;
  const bounds = dates.map(dayBounds);
  const from = bounds[0]![0], until = bounds.at(-1)![1];
  let previous = one<AttendanceFact>(db, attendanceFacts+' AND at<? ORDER BY version DESC,position DESC LIMIT 1',employee.id,from);
  const marks = many<AttendanceFact>(db, attendanceFacts+' AND at>=? AND at<? AND at<=? ORDER BY version,position',employee.id,from,until,now);
  const head = effectiveHead(db,employee.id);
  const activeStart = head && head.action !== 'end' ? one<{at:number}>(db, attendanceFacts+" AND first=? AND action='start'",employee.id,head.first)?.at : undefined;
  const openSince = activeStart !== undefined && activeStart < until && now >= from ? activeStart : null;
  const changes = periodChanges(db,employee.id,from,until,now);
  const pending = changes.filter(c=>c.decided===null);
  const latest = changes.filter(c=>c.decided!==null).sort((a,b)=>b.decided!-a.decided! || b.id-a.id)[0];
  let j=0;
  const days:PeriodDay[] = dates.map((date,i)=>{
    const [lo,hi] = bounds[i]!;
    const begin=j;
    while (j<marks.length && marks[j]!.at<hi) j++;
    const rows=marks.slice(begin,j);
    const lastFact=rows.at(-1)??previous;
    const hasNext=!!(head && lastFact && (head.version!==lastFact.version || head.position!==lastFact.position));
    const slice=attendanceSlice(previous,rows,lo,Math.min(hi,now),hasNext);
    previous=lastFact;
    return {date,workMs:slice.workMs,breakMs:slice.breakMs,intervals:slice.intervals,
      open:openSince!==null && openSince<hi && now>=lo,
      pending:pending.filter(c=>c.begin<hi && (c.end>lo || c.begin===c.end && c.begin>=lo)).map(c=>c.id)};
  });
  const facts:TimesheetFacts = {employee,kind,first,last,days,
    workMs:days.reduce((sum,d)=>sum+d.workMs,0),breakMs:days.reduce((sum,d)=>sum+d.breakMs,0),
    openSince,pending:pending.map(({id,type,date})=>({id,type,date})),
    lastCorrection:latest?{id:latest.id,name:latest.reviewer!,requester:latest.requester,at:latest.decided!}:null};
  const control=timesheetControl(db,employee.id,dates,days);
  if(control) facts.control=control;
  const digest=createHash('sha256').update(JSON.stringify(facts)).digest('hex');
  const history=many<PeriodApproval>(db,`SELECT version,reviewer_name reviewer,approved_at at,source_digest digest FROM timesheet_approvals
    WHERE employee_id=? AND kind=? AND period_start=? ORDER BY version DESC`,employee.id,kind,first);
  const ended=until<=now;
  // Unanswered overtime blocks approval like an open shift or a pending correction (owner decision 13.12.2026).
  const status = openSince!==null || pending.length || control?.pendingCases.length ? 'blocked' : !ended ? 'running' :
    !history.length ? 'ready' : history[0]!.digest===digest ? 'approved':'changed';
  return {...facts,observedAt:now,ended,digest,history,status};
}
export const defaultAnchor=(now:number)=>berlinDate(now);
