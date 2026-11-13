import 'server-only';
import { many, one, type Sqlite } from '../customer-workspace/customer-repository';
import { stateAfter, type ShiftFact, type ShiftInterval, type ShiftDay, type ShiftMember, type ShiftView } from '@/shifts/shift-contract';
import { fail } from '../processing/lot-request';

const dayFormat = new Intl.DateTimeFormat('en-CA', {timeZone:'Europe/Berlin', year:'numeric', month:'2-digit', day:'2-digit'});
export const berlinDate = (instant: number) => dayFormat.format(instant);
function midnight(iso: string) {
  // Local midnight in Berlin exists on both clock-change days. Find its UTC instant without assuming a fixed offset.
  const anchor = Date.parse(iso+'T00:00:00Z');
  let low = anchor - 24*3600000, high = anchor + 24*3600000;
  while (high-low>1) { const mid = low+Math.floor((high-low)/2); if (berlinDate(mid)<iso) low=mid; else high=mid; }
  return high;
}
export function dayBounds(date: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date<'2000-01-01' || date>'2199-12-31') return fail('INVALID_INPUT');
  const anchor = Date.parse(date+'T00:00:00Z');
  if (!Number.isFinite(anchor) || new Date(anchor).toISOString().slice(0,10)!==date) return fail('INVALID_INPUT');
  return [midnight(date),midnight(new Date(anchor+86400000).toISOString().slice(0,10))] as const;
}
type Head = ShiftFact & {first: number};
const fields = 'kind action, occurred_at at, version, shift_start first';
export const shiftHead = (db: Sqlite, employee: string) => one<Head>(db,
  'SELECT '+fields+' FROM shift_events WHERE employee_id=? ORDER BY version DESC LIMIT 1',employee);
export function daySummary(db: Sqlite, employee: string, date: string, now: number): ShiftDay {
  const [from, until] = dayBounds(date), to=Math.min(until,now);
  const previous=one<ShiftFact>(db,'SELECT '+fields+' FROM shift_events WHERE employee_id=? AND occurred_at<? ORDER BY occurred_at DESC,version DESC LIMIT 1',employee,from);
  const rows=many<ShiftFact>(db,'SELECT '+fields+' FROM shift_events WHERE employee_id=? AND occurred_at>=? AND occurred_at<? AND occurred_at<=? ORDER BY occurred_at,version',employee,from,until,now);
  const intervals:ShiftInterval[]=[];
  let fact=previous, workMs=0, breakMs=0;
  function add(end:number,open:boolean) {
    if (!fact) return;
    const state=stateAfter(fact.action), start=Math.max(from,fact.at);
    if (state==='off' || end<start || (end===start&&!open)) return;
    intervals.push({state,from:start,to:end,open});
    if (state==='working') workMs+=end-start; else breakMs+=end-start;
  }
  for (const next of rows) { add(next.at,false); fact=next; }
  // A past day's slice can still belong to a forgotten, unclosed interval. Look for its actual successor.
  const open=!!fact && stateAfter(fact.action)!=='off' && !one(db,'SELECT 1 FROM shift_events WHERE employee_id=? AND version=?',employee,fact.version+1);
  if (to>=from) add(to,open);
  return {date,workMs,breakMs,intervals,open};
}
function teamNow(db: Sqlite): ShiftMember[] {
  return many<ShiftMember>(db,`SELECT a.id,a.display_name name,a.active,
    CASE h.kind WHEN 'break' THEN 'onBreak' ELSE 'working' END state,first.occurred_at start,h.occurred_at since
    FROM employee_accounts a JOIN shift_events h ON h.employee_id=a.id
      AND h.version=(SELECT max(version) FROM shift_events WHERE employee_id=a.id)
    JOIN shift_events first ON first.employee_id=h.employee_id AND first.version=h.shift_start
    WHERE h.kind<>'end' ORDER BY h.kind='break',a.display_name,a.id`);
}
export function shiftView(db: Sqlite, employee: string, date: string, now: number, team: boolean): ShiftView {
  const head=shiftHead(db,employee), state=stateAfter(head?.action);
  const events=head?many<ShiftFact>(db,'SELECT '+fields+' FROM shift_events WHERE employee_id=? AND shift_start=? ORDER BY version',employee,head.first):[];
  let workMs=0, breakMs=0;
  for (let i=0;i<events.length;i++) {
    const fact=events[i]!, length=Math.max(0,(events[i+1]?.at??now)-fact.at);
    if (stateAfter(fact.action)==='working') workMs+=length; else if (fact.action==='break') breakMs+=length;
  }
  return {observedAt:now,today:berlinDate(now),version:head?.version??0,state,start:events[0]?.at??null,
    since:head?.at??null,workMs,breakMs,day:daySummary(db,employee,date,now),team:team?teamNow(db):null};
}
