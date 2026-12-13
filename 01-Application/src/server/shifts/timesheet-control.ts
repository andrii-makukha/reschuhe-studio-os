import 'server-only';
import type { OvertimeStatus, PlanLine, SheetMark, TimesheetControl } from '@/shifts/control-contract';
import type { PeriodDay } from '@/shifts/timesheet-contract';
import { berlinInstant, dayRule, wallMinutes } from '@/shifts/work-calendar';
import { many, type Sqlite } from '../customer-workspace/customer-repository';
import { readSetting, STUDIO_ID } from '../settings/settings-store';
import { calendarSettings, casesOf } from './control';

const closureKind = { 'off-hours-limit': 'off-hours-limit' } as const;
/** Work time inside [from, until): the overtime actually worked, from the period's real intervals. */
function worked(days: readonly PeriodDay[], from: number, until: number) {
  let ms = 0;
  for (const day of days) for (const interval of day.intervals) if (interval.state === 'working') ms += Math.max(0, Math.min(until, interval.to) - Math.max(from, interval.from));
  return ms;
}

/**
 * F74 §3.6 for one employee and period: overtime rows with status, automatic closes, holidays and closed days, and the totals
 * plan / approved / not approved / pending. Undefined while the period holds no shift with a recorded plan.
 */
export function timesheetControl(db: Sqlite, employee: string, dates: readonly string[], days: readonly PeriodDay[]): TimesheetControl | undefined {
  const plans = many<{ shift_start: number; berlin_day: string; kind: string; planned_start: number | null; planned_end: number | null; created_at: number }>(db,
    'SELECT shift_start,berlin_day,kind,planned_start,planned_end,created_at FROM shift_plans WHERE studio_id=? AND employee_id=? AND berlin_day>=? AND berlin_day<=? ORDER BY shift_start',
    STUDIO_ID, employee, dates[0]!, dates.at(-1)!);
  if (!plans.length) return undefined;
  const calendar = calendarSettings(db), marks: SheetMark[] = [];
  const lines: PlanLine[] = [];
  // A recorded day keeps the break in effect when its shift started; a day without a shift the break in effect at its planned end,
  // so a later change of the setting does not reopen approved periods.
  const addPlan = (start: number, end: number, breakMinutes: number) => {
    const ms = Math.max(0, end - start - breakMinutes * 60_000), from = wallMinutes(start), until = wallMinutes(end);
    const line = lines.find(item => item.start === from && item.end === until && item.breakMinutes === breakMinutes && item.ms === ms);
    if (line) line.days++; else lines.push({ start: from, end: until, breakMinutes, ms, days: 1 });
    return ms;
  };
  let plannedMs = 0;
  for (const date of dates) {
    const recorded = plans.find(item => item.berlin_day === date && item.kind === 'workday');
    if (recorded) { plannedMs += addPlan(recorded.planned_start!, recorded.planned_end!, readSetting(db, 'workday.planned-break-minutes', recorded.created_at) as number); continue; }
    const rule = dayRule(date, calendar);
    if (rule.kind === 'workday') plannedMs += addPlan(berlinInstant(date, rule.start), berlinInstant(date, rule.end), readSetting(db, 'workday.planned-break-minutes', berlinInstant(date, rule.end)) as number);
    else if (rule.why !== 'weekend') marks.push({ date, kind: rule.why === 'holiday' ? 'holiday' : 'closed', from: null, until: null, status: null, ms: 0, label: rule.holiday ?? rule.label ?? null });
  }
  const totals: Record<OvertimeStatus, number> = { pending: 0, approved: 0, changed: 0, rejected: 0 }, pendingCases: TimesheetControl['pendingCases'] = [];
  for (const plan of plans) {
    for (const item of casesOf(db, employee, plan.shift_start)) {
      const end = item.status === 'changed' ? item.decision!.until ?? item.until : item.until;
      const ms = worked(days, item.from, end);
      totals[item.status] += ms;
      if (item.status === 'pending') pendingCases.push({ id: item.id, date: plan.berlin_day });
      marks.push({ date: plan.berlin_day, kind: item.origin, from: item.from, until: end, status: item.status, ms, label: null });
    }
  }
  for (const row of many<{ shift_start: number; basis: string; closed_at: number; late: number }>(db,
    `SELECT c.shift_start,c.basis,c.closed_at,c.late FROM shift_auto_closures c WHERE c.studio_id=? AND c.employee_id=? AND c.shift_start IN (${plans.map(() => '?').join(',')}) ORDER BY c.closed_at`,
    STUDIO_ID, employee, ...plans.map(plan => plan.shift_start))) {
    const date = plans.find(plan => plan.shift_start === row.shift_start)!.berlin_day;
    marks.push({ date, kind: row.late ? 'late' : closureKind[row.basis as keyof typeof closureKind] ?? 'auto', from: null, until: row.closed_at, status: null, ms: 0, label: null });
  }
  marks.sort((a, b) => a.date.localeCompare(b.date) || (a.from ?? a.until ?? 0) - (b.from ?? b.until ?? 0));
  return { plannedMs, approvedMs: totals.approved + totals.changed, rejectedMs: totals.rejected, pendingMs: totals.pending, marks, plans: lines, pendingCases };
}
