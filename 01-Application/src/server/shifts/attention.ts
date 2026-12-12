import 'server-only';
import type { DeputyRight, ManagerAbsence } from '@/settings/settings-registry';
import { berlinDate, berlinDayBounds } from '@/shifts/berlin-calendar';
import { arbzgIssues, type ArbzgThresholds, type ShiftAttention } from '@/shifts/control-contract';
import type { HolidaySettings } from '@/shifts/work-calendar';
import { many, one, type Sqlite } from '../customer-workspace/customer-repository';
import { readSetting, STUDIO_ID } from '../settings/settings-store';
import { casesOf, caseById, deputyRightsOf, routedToDeputy } from './control';
import { daySummary } from './ledger';
import { reviewAttention } from './review';

const DAY = 86_400_000;
export function arbzgThresholds(db: Sqlite): ArbzgThresholds {
  return { break6: readSetting(db, 'arbzg.break-after-6h') as number, break9: readSetting(db, 'arbzg.break-after-9h') as number, dailyHours: readSetting(db, 'arbzg.daily-warning-hours') as number };
}

/**
 * F74 §4.2: the rows of "Attention" for the leadership and, where a right and the routing allow it, for a deputy.
 * One employee + one day + one kind is one row with a count and the latest time.
 */
export function shiftAttention(db: Sqlite, actor: string, manager: boolean, now: number): ShiftAttention {
  const rights: readonly DeputyRight[] = manager ? [] : deputyRightsOf(db, actor);
  if (!manager && !rights.length) return { role: null, cases: [], closures: [], arbzg: [], reviews: [], holidaysToConfirm: null, deputyDecisions: [] };
  const today = berlinDate(now), [dayStart] = berlinDayBounds(today);
  const pending = many<{ id: string; employee_id: string; shift_start: number }>(db, `SELECT c.id,c.employee_id,c.shift_start FROM overtime_cases c
    WHERE c.studio_id=? AND NOT EXISTS (SELECT 1 FROM overtime_decisions d WHERE d.studio_id=c.studio_id AND d.case_id=c.id) ORDER BY c.created_at`, STUDIO_ID);
  const cases = pending.map(row => caseById(db, row.id)!).filter(item => manager || (rights.includes('overtime') && item.employeeId !== actor && routedToDeputy(db, item.createdAt, now)));
  if (!manager) return { role: 'deputy', cases, closures: [], arbzg: [], reviews: reviewAttention(db, now, rights), holidaysToConfirm: null, deputyDecisions: [] };
  // Automatic closes of today, and late ones found today, grouped per employee, day and kind.
  const closures = many<{ employee_id: string; name: string; closed_at: number; late: number; basis: string; paused: number; created_at: number }>(db,
    `SELECT c.employee_id,a.display_name name,c.closed_at,c.late,c.basis,c.created_at,(SELECT count(*) FROM shift_auto_pauses p WHERE p.studio_id=c.studio_id AND p.employee_id=c.employee_id AND p.end_version=c.end_version) paused
     FROM shift_auto_closures c JOIN employee_accounts a ON a.id=c.employee_id WHERE c.studio_id=? AND (c.closed_at>=? OR c.created_at>=?) ORDER BY c.closed_at`, STUDIO_ID, dayStart, dayStart);
  const grouped = new Map<string, ShiftAttention['closures'][number]>();
  for (const row of closures) {
    const kind = row.late ? 'late' : row.basis === 'off-hours-limit' ? 'off-hours-limit' : 'auto';
    for (const [type, count] of [[kind, 1], ...(row.paused ? [['paused', row.paused]] as const : [])] as const) {
      const key = [row.employee_id, berlinDate(row.closed_at), type].join('|'), current = grouped.get(key);
      grouped.set(key, { employeeId: row.employee_id, name: row.name, day: berlinDate(row.closed_at), kind: type, count: (current?.count ?? 0) + count, at: Math.max(current?.at ?? 0, row.closed_at) });
    }
  }
  const thresholds = arbzgThresholds(db);
  const worked = many<{ id: string; name: string }>(db, `SELECT DISTINCT a.id,a.display_name name FROM employee_accounts a JOIN effective_shift_marks m ON m.employee_id=a.id
    WHERE m.at>=? OR m.first IN (SELECT first FROM effective_shift_marks h WHERE h.employee_id=a.id AND h.action<>'end'
      AND (h.version,h.position)=(SELECT version,position FROM effective_shift_marks WHERE employee_id=a.id ORDER BY version DESC,position DESC LIMIT 1)) ORDER BY name`, dayStart);
  const arbzg = worked.flatMap(person => {
    const day = daySummary(db, person.id, today, now);
    return arbzgIssues(day.workMs, day.breakMs, thresholds).map(kind => ({ employeeId: person.id, name: person.name, day: today, kind, workMs: day.workMs, breakMs: day.breakMs }));
  });
  // §10: in December, a daily reminder to check next year's holidays until the year is confirmed.
  const holidays = readSetting(db, 'workday.holidays') as HolidaySettings, year = Number(today.slice(0, 4)) + 1;
  const holidaysToConfirm = today.slice(5, 7) === '12' && !holidays.confirmed.includes(year) ? year : null;
  // §12: after a manager's absence, the deputy's decisions of that time in one row, for a week after the return.
  const absences = (readSetting(db, 'roles.manager-absences') as readonly ManagerAbsence[]).filter(item => item.employeeId === actor && item.to < today && Date.parse(item.to + 'T00:00:00Z') + 8 * DAY > now);
  const deputyDecisions = absences.map(absence => {
    const [from] = berlinDayBounds(absence.from), [, until] = berlinDayBounds(absence.to);
    const decided = one<{ n: number; last: number | null }>(db, `SELECT count(*) n,max(at) last FROM (SELECT decided_at at FROM overtime_decisions WHERE studio_id=? AND decided_as='deputy' AND decided_at>=? AND decided_at<?
      UNION ALL SELECT decided_at FROM delegated_decisions WHERE studio_id=? AND decided_at>=? AND decided_at<?)`, STUDIO_ID, from, until, STUDIO_ID, from, until)!;
    return { from: absence.from, to: absence.to, label: absence.label, count: decided.n, last: decided.last };
  }).filter(item => item.count > 0);
  return { role: 'manager', cases, closures: [...grouped.values()], arbzg, reviews: reviewAttention(db, now, null), holidaysToConfirm, deputyDecisions };
}

/** Cases of one shift for the shift's journal (own or, for the leadership, anyone's). */
export const shiftCases = casesOf;
