import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import type { Deputy, DeputyRight, ManagerAbsence, OvertimeReason } from '@/settings/settings-registry';
import { berlinDate } from '@/shifts/berlin-calendar';
import type { AutoClosure, ClosureBasis, OvertimeCase, OvertimeOrigin, OvertimeStatus, ShiftControlView, ShiftPlan } from '@/shifts/control-contract';
import { berlinInstant, dayLimit, dayRule, plannedWindow, type CalendarSettings, type ClosedDay, type HolidaySettings, type WeekHours } from '@/shifts/work-calendar';
import { many, one, run, type Sqlite } from '../customer-workspace/customer-repository';
import { fail, keys, uuid, type Input } from '../processing/lot-request';
import { openTreatmentPredicate } from '../processing/treatment-schema';
import { readSetting, settingVersion, STUDIO_ID } from '../settings/settings-store';
import { effectiveHead, shiftFacts } from './effective-ledger';
import { generalHead } from './general-work';

/**
 * F74 (owner decisions 11.12.2026): planned shift windows, automatic closing, overtime and the deputy.
 * Rules are fixed when a shift starts (shift_plans); everything after reads the recorded window, never the current setting.
 */
const HOUR = 3_600_000, MINUTE = 60_000;
/** A close found more than this after it was due happened at start-up or on reading after the Mac was off. */
export const LATE_AFTER_MS = 5 * MINUTE;
/** The reason written to a service paused by the system; the screen shows "system, shift closed" from shift_auto_pauses. */
export const AUTO_PAUSE_REASON = 'Durch automatisches Schichtende angehalten';

export function calendarSettings(db: Sqlite): CalendarSettings {
  return { hours: readSetting(db, 'workday.hours') as WeekHours, holidays: readSetting(db, 'workday.holidays') as HolidaySettings, closedDays: readSetting(db, 'workday.closed-days') as readonly ClosedDay[] };
}
/** Grows with every change of the week, the holidays or the closed days: the rules a plan was computed under. */
const calendarVersion = (db: Sqlite) => settingVersion(db, 'workday.hours') + settingVersion(db, 'workday.holidays') + settingVersion(db, 'workday.closed-days');

interface PlanRow { kind: ShiftPlan['kind']; berlin_day: string; planned_start: number | null; planned_end: number | null }
const planOf = (db: Sqlite, employee: string, first: number) =>
  one<PlanRow>(db, 'SELECT kind,berlin_day,planned_start,planned_end FROM shift_plans WHERE studio_id=? AND employee_id=? AND shift_start=?', STUDIO_ID, employee, first);
const startAt = (db: Sqlite, employee: string, first: number) => one<{ at: number }>(db, 'SELECT occurred_at at FROM shift_events WHERE employee_id=? AND version=?', employee, first)!.at;

function insertCase(db: Sqlite, row: { id?: string; employee: string; first: number; origin: OvertimeOrigin; from: number; until: number; reason?: string | null; text?: string | null; reasonsVersion?: number | null; by?: string | null; at: number; previous?: string | null; commandId?: string }) {
  const id = row.id ?? randomUUID();
  run(db, `INSERT INTO overtime_cases(studio_id,id,employee_id,shift_start,origin,from_at,until_at,reason_code,reason_text,reasons_version,created_by,created_at,previous_case_id,command_id)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, STUDIO_ID, id, row.employee, row.first, row.origin, row.from, row.until, row.reason ?? null, row.text ?? null,
    row.reasonsVersion ?? null, row.by ?? null, row.at, row.previous ?? null, row.commandId ?? randomUUID());
  return id;
}

/** §3.1-3.2: written in the same transaction as the start mark. Early and off-hours starts open a case for the leadership. */
export function recordPlan(db: Sqlite, employee: string, first: number, at: number, commandId: string) {
  const window = plannedWindow(at, calendarSettings(db));
  run(db, `INSERT INTO shift_plans(studio_id,employee_id,shift_start,berlin_day,kind,planned_start,planned_end,settings_version,created_at,command_id)
    VALUES(?,?,?,?,?,?,?,?,?,?)`, STUDIO_ID, employee, first, window.day, window.kind, window.kind === 'workday' ? window.start : null,
    window.kind === 'workday' ? window.end : null, calendarVersion(db), at, commandId);
  if (window.kind === 'workday' && at < window.start) insertCase(db, { employee, first, origin: 'early-start', from: at, until: window.start, at });
  if (window.kind === 'off-hours') insertCase(db, { employee, first, origin: 'off-hours', from: at, until: Math.max(at + 1000, Math.min(at + offHoursLimit(db), dayLimit(at))), at });
}
const offHoursLimit = (db: Sqlite) => (readSetting(db, 'shifts.off-hours-limit-hours') as number) * HOUR;
/** A shift without a plan (started before schema 41 despite the upgrade guard): only the 10 h / 23:59 safety applies. */
function ensurePlan(db: Sqlite, employee: string, first: number, now: number): PlanRow {
  const plan = planOf(db, employee, first);
  if (plan) return plan;
  const at = startAt(db, employee, first);
  run(db, `INSERT INTO shift_plans(studio_id,employee_id,shift_start,berlin_day,kind,planned_start,planned_end,settings_version,created_at,command_id)
    VALUES(?,?,?,?,'legacy',NULL,NULL,0,?,?)`, STUDIO_ID, employee, first, berlinDate(at), now, randomUUID());
  return planOf(db, employee, first)!;
}

interface CaseRow {
  id: string; employee_id: string; name: string; shift_start: number; origin: OvertimeOrigin; from_at: number; until_at: number; reason_code: string | null;
  reason_text: string | null; reason_label: string | null; created_at: number; previous_case_id: string | null; d_version: number | null; decision: 'approved' | 'rejected' | 'changed' | null;
  d_until: number | null; decided_at: number | null; decided_as: 'manager' | 'deputy' | null; comment: string | null; decided_name: string | null;
}
// A renamed reason keeps its old wording on earlier requests: the label is read from the list version the request used.
const caseSelect = `SELECT c.id,c.employee_id,a.display_name name,c.shift_start,c.origin,c.from_at,c.until_at,c.reason_code,c.reason_text,c.created_at,c.previous_case_id,
  (SELECT r.value->>'$.label' FROM setting_values v,json_each(v.value_json) r WHERE v.studio_id=c.studio_id AND v.scope='studio' AND v.key='shifts.overtime-reasons'
    AND v.version=c.reasons_version AND r.value->>'$.code'=c.reason_code) reason_label,
  d.version d_version,d.decision,d.until_at d_until,d.decided_at,d.decided_as,d.comment,b.display_name decided_name
  FROM overtime_cases c JOIN employee_accounts a ON a.id=c.employee_id
  LEFT JOIN overtime_decisions d ON d.studio_id=c.studio_id AND d.case_id=c.id AND d.version=(SELECT max(version) FROM overtime_decisions WHERE studio_id=c.studio_id AND case_id=c.id)
  LEFT JOIN employee_accounts b ON b.id=d.decided_by WHERE c.studio_id=?`;
const toCase = (row: CaseRow): OvertimeCase => ({
  id: row.id, employeeId: row.employee_id, employeeName: row.name, shiftStart: row.shift_start, origin: row.origin, from: row.from_at, until: row.until_at,
  reasonCode: row.reason_code, reasonText: row.reason_text, reasonLabel: row.reason_label ?? null, createdAt: row.created_at, status: row.decision ?? 'pending', version: row.d_version ?? 0,
  decision: row.decision ? { by: row.decided_name!, at: row.decided_at!, as: row.decided_as!, until: row.d_until, comment: row.comment } : null,
});
export const casesOf = (db: Sqlite, employee: string, first: number) =>
  many<CaseRow>(db, caseSelect + ' AND c.employee_id=? AND c.shift_start=? ORDER BY c.created_at,c.id', STUDIO_ID, employee, first).map(toCase);
export const caseById = (db: Sqlite, id: string) => { const row = one<CaseRow>(db, caseSelect + ' AND c.id=?', STUDIO_ID, id); return row ? toCase(row) : undefined; };

export interface Due { at: number; basis: ClosureBasis; caseId: string | null }
type Override = { caseId: string; status: OvertimeStatus; until: number | null; at: number };
/** When an open shift closes by itself (§3.3): the planned end, or the end of its overtime, or the off-hours safety. */
export function dueOf(db: Sqlite, employee: string, first: number, now: number, override?: Override): Due {
  const plan = planOf(db, employee, first) ?? { kind: 'legacy', planned_end: null } as Pick<PlanRow, 'kind' | 'planned_end'>;
  let due: Due = plan.kind === 'workday' ? { at: plan.planned_end!, basis: 'planned-end', caseId: null } : { at: offHoursDue(db, employee, first, now), basis: 'off-hours-limit', caseId: null };
  for (const item of casesOf(db, employee, first)) {
    const status = override?.caseId === item.id ? override.status : item.status;
    const decidedAt = override?.caseId === item.id ? override.at : item.decision?.at ?? 0;
    if (item.origin === 'early-start') continue;
    if (item.origin === 'off-hours') {
      // A rejected off-hours start closes the shift when the leadership decides; approval leaves the safety as it is.
      if (status === 'rejected') due = { at: decidedAt, basis: 'rejected-overtime', caseId: item.id };
      continue;
    }
    if (status === 'pending') due = { at: item.until, basis: 'pending-until', caseId: item.id };
    else if (status === 'approved') due = { at: item.until, basis: 'overtime-end', caseId: item.id };
    else if (status === 'changed') due = { at: override?.caseId === item.id ? override.until! : item.decision!.until!, basis: 'overtime-end', caseId: item.id };
    // Rejected after the end in effect has passed (or outside working hours): the shift ends at the decision, not backdated.
    else if (plan.kind !== 'workday' || decidedAt >= due.at) due = { at: decidedAt, basis: 'rejected-overtime', caseId: item.id };
  }
  return due;
}
/** The moment the shift reaches the off-hours limit of work (breaks do not count), at the latest 23:59 of its day. */
function offHoursDue(db: Sqlite, employee: string, first: number, now: number) {
  const facts = shiftFacts(db, employee, first), limit = offHoursLimit(db), cap = dayLimit(facts[0]?.at ?? now);
  let worked = 0;
  for (let index = 0; index < facts.length; index++) {
    const fact = facts[index]!, next = facts[index + 1];
    if (fact.action === 'end') break;
    if (fact.action === 'break') continue;
    const length = next ? next.at - fact.at : Infinity;
    if (worked + length >= limit) return Math.min(cap, fact.at + limit - worked);
    worked += length;
  }
  return cap;
}

/** Closes an open shift by the system: pauses running services at the same moment, then writes the end and its marks. */
export function closeShift(db: Sqlite, employee: string, due: Due, now: number, atDecision = false): AutoClosure | null {
  const head = effectiveHead(db, employee);
  if (!head || head.action === 'end') return null;
  const raw = one<{ v: number }>(db, 'SELECT max(version) v FROM shift_events WHERE employee_id=?', employee)!.v;
  const lastService = one<{ at: number | null }>(db, 'SELECT max(occurred_at) at FROM treatment_events WHERE worker_id=?', employee)?.at ?? 0;
  // After the Mac was off, a later mark (a resumed service, a general task) moves the close to that mark (§3.3 point 11).
  const closedAt = atDecision ? Math.max(now, head.at, lastService, generalHead(db, employee).at) : Math.max(due.at, head.at, lastService, generalHead(db, employee).at);
  const open = many<{ root_id: string; part: number; assignment_version: number; line_id: string; version: number; attempt: number; occurred_at: number; quantity: number }>(db,
    `SELECT t.root_id,t.part,t.assignment_version,t.line_id,t.version,t.attempt,t.occurred_at,t.quantity FROM treatment_events t WHERE t.worker_id=? AND ${openTreatmentPredicate}`, employee);
  for (const service of open) {
    const fingerprint = createHash('sha256').update(JSON.stringify(['shift-auto-pause', service.root_id, service.part, service.line_id, service.version + 1, closedAt])).digest('hex');
    run(db, `INSERT INTO treatment_events(root_id,part,assignment_version,line_id,version,attempt,kind,actor_id,worker_id,occurred_at,credit_ms,quantity,reason,command_id,fingerprint)
      VALUES(?,?,?,?,?,?,'pause',?,?,?,?,?,?,?,?)`, service.root_id, service.part, service.assignment_version, service.line_id, service.version + 1, service.attempt,
      employee, employee, closedAt, closedAt - service.occurred_at, service.quantity, AUTO_PAUSE_REASON, randomUUID(), fingerprint);
  }
  run(db, 'INSERT INTO shift_events(employee_id,version,shift_start,kind,occurred_at,command_id) VALUES(?,?,?,?,?,?)', employee, raw + 1, head.first, 'end', closedAt, randomUUID());
  const late = !atDecision && now - due.at > LATE_AFTER_MS;
  run(db, `INSERT INTO shift_auto_closures(studio_id,employee_id,end_version,shift_start,basis,case_id,due_at,closed_at,late,created_at,command_id) VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
    STUDIO_ID, employee, raw + 1, head.first, due.basis, due.caseId, atDecision ? closedAt : due.at, closedAt, late ? 1 : 0, now, randomUUID());
  for (const service of open) run(db, 'INSERT INTO shift_auto_pauses(studio_id,root_id,part,line_id,version,employee_id,end_version,created_at) VALUES(?,?,?,?,?,?,?,?)',
    STUDIO_ID, service.root_id, service.part, service.line_id, service.version + 1, employee, raw + 1, now);
  return { at: closedAt, dueAt: atDecision ? closedAt : due.at, basis: due.basis, late, pausedServices: open.length };
}

const openShifts = (db: Sqlite, employee?: string) => many<{ employee_id: string; first: number }>(db, `SELECT h.employee_id,h.first FROM effective_shift_marks h
  WHERE (h.version,h.position)=(SELECT version,position FROM effective_shift_marks WHERE employee_id=h.employee_id ORDER BY version DESC,position DESC LIMIT 1)
  AND h.action<>'end'${employee ? ' AND h.employee_id=?' : ''}`, ...(employee ? [employee] : []));
/** Shifts whose close is due; read-only, so a reader can decide whether a writing pass is needed at all. */
export function dueShifts(db: Sqlite, now: number, employee?: string) {
  return openShifts(db, employee).filter(shift => dueOf(db, shift.employee_id, shift.first, now).at <= now);
}
/**
 * The background pass and every read of shifts close what is due, including after the Mac was off (§3.3 point 11).
 * It runs in an IMMEDIATE transaction, so two passes (the timer and a read) never both close the same shift: the second
 * one finds the end mark of the first and writes nothing, also after a restart.
 */
export function closeDueShifts(db: Sqlite, now: number, employee?: string) {
  const closed: { employee: string; closure: AutoClosure }[] = [];
  for (const shift of openShifts(db, employee)) {
    ensurePlan(db, shift.employee_id, shift.first, now);
    const due = dueOf(db, shift.employee_id, shift.first, now);
    if (due.at > now) continue;
    const closure = closeShift(db, shift.employee_id, due, now);
    if (closure) closed.push({ employee: shift.employee_id, closure });
  }
  return closed;
}

/** F74 §3.3 point 3: employees whose shift is inside the warning before its automatic close (for the sign-in tiles). */
export function shiftsEnding(db: Sqlite, now: number) {
  const warning = (readSetting(db, 'shifts.warning-minutes') as number) * MINUTE;
  return new Set(openShifts(db).filter(shift => { const due = dueOf(db, shift.employee_id, shift.first, now).at; return now >= due - warning && now < due; }).map(shift => shift.employee_id));
}
/** §12: deputies by the current version of the setting; an inactive employee or a manager has no deputy rights. */
export function deputyRightsOf(db: Sqlite, employee: string): readonly DeputyRight[] {
  const deputy = (readSetting(db, 'roles.deputies') as readonly Deputy[]).find(item => item.employeeId === employee);
  if (!deputy || !one(db, 'SELECT 1 FROM employee_accounts WHERE id=? AND active=1', employee) || isManager(db, employee)) return [];
  return deputy.rights;
}
const isManager = (db: Sqlite, employee: string) => !!one(db, "SELECT 1 FROM employee_roles WHERE employee_id=? AND role='Management'", employee);
const managers = (db: Sqlite) => many<{ id: string }>(db, "SELECT a.id FROM employee_accounts a JOIN employee_roles r ON r.employee_id=a.id AND r.role='Management' WHERE a.active=1").map(row => row.id);
export function managersAbsent(db: Sqlite, now: number) {
  const today = berlinDate(now), absences = readSetting(db, 'roles.manager-absences') as readonly ManagerAbsence[];
  return managers(db).every(id => absences.some(item => item.employeeId === id && item.from <= today && item.to >= today));
}
/** The leadership sees a case first; a deputy sees it at once if every manager is marked absent or none is on shift, else after the escalation time. */
export function routedToDeputy(db: Sqlite, createdAt: number, now: number) {
  if (managersAbsent(db, now)) return true;
  const onShift = new Set(openShifts(db).map(shift => shift.employee_id));
  if (!managers(db).some(id => onShift.has(id))) return true;
  return now - createdAt >= (readSetting(db, 'roles.deputy-escalation-minutes') as number) * MINUTE;
}

/** §3.3 points 4-5: a request or an extension; the reason is required, "other" needs a text. */
export function requestOvertime(db: Sqlite, employee: string, input: Input, now: number): OvertimeCase {
  keys(input, ['action', 'until', 'reason', 'text', 'commandId']);
  const { until, reason, text, commandId } = input;
  if (typeof commandId !== 'string' || !uuid.test(commandId) || typeof until !== 'number' || !Number.isSafeInteger(until) || typeof reason !== 'string'
    || (text !== null && typeof text !== 'string')) return fail('INVALID_INPUT');
  const note = typeof text === 'string' ? text.trim() || null : null;
  const prior = one<{ id: string; employee_id: string; until_at: number; reason_code: string }>(db, 'SELECT id,employee_id,until_at,reason_code FROM overtime_cases WHERE command_id=?', commandId);
  if (prior) return prior.employee_id === employee && prior.until_at === until && prior.reason_code === reason ? caseById(db, prior.id)! : fail('CONFLICT');
  const head = effectiveHead(db, employee);
  if (!head || head.action === 'end') return fail('SHIFT_REQUIRED');
  const plan = ensurePlan(db, employee, head.first, now), requests = casesOf(db, employee, head.first).filter(item => item.origin === 'request' || item.origin === 'extension');
  if (requests.some(item => item.status === 'pending')) return fail('CONFLICT');
  const last = requests.at(-1), extending = !!last && (last.status === 'approved' || last.status === 'changed');
  const shiftStart = startAt(db, employee, head.first);
  const from = extending ? dueOf(db, employee, head.first, now).at : plan.kind === 'workday' ? plan.planned_end! : shiftStart;
  const reasons = readSetting(db, 'shifts.overtime-reasons') as readonly OvertimeReason[];
  if (until <= Math.max(from, now) || until > dayLimit(shiftStart) || !reasons.some(item => item.code === reason)
    || (reason === 'other' && !note) || (note !== null && note.length > 500)) return fail('INVALID_INPUT');
  const id = insertCase(db, { employee, first: head.first, origin: extending ? 'extension' : 'request', from, until, reason, text: note,
    reasonsVersion: settingVersion(db, 'shifts.overtime-reasons'), by: employee, at: now, previous: extending ? last!.id : null, commandId });
  return caseById(db, id)!;
}

/** §3.3 points 5-7 and §12: approve, change or reject. The first answer wins; the second gets a version conflict. */
export function decideOvertime(db: Sqlite, actor: string, manager: boolean, input: Input, now: number): OvertimeCase {
  keys(input, ['action', 'caseId', 'decision', 'until', 'comment', 'expectedVersion', 'commandId']);
  const { caseId, decision, until, comment, expectedVersion, commandId } = input;
  if (typeof caseId !== 'string' || !uuid.test(caseId) || typeof commandId !== 'string' || !uuid.test(commandId) || !['approved', 'rejected', 'changed'].includes(decision as string)
    || (until !== null && (typeof until !== 'number' || !Number.isSafeInteger(until))) || (comment !== null && typeof comment !== 'string')
    || typeof expectedVersion !== 'number' || !Number.isSafeInteger(expectedVersion) || expectedVersion < 0) return fail('INVALID_INPUT');
  const note = typeof comment === 'string' ? comment.trim() || null : null;
  const prior = one<{ case_id: string; decided_by: string; version: number; decision: string }>(db, 'SELECT case_id,decided_by,version,decision FROM overtime_decisions WHERE command_id=?', commandId);
  if (prior) return prior.case_id === caseId && prior.decided_by === actor && prior.version === expectedVersion + 1 && prior.decision === decision ? caseById(db, caseId)! : fail('CONFLICT');
  const item = caseById(db, caseId) ?? fail('INVALID_INPUT');
  const self = item.employeeId === actor;
  const role = manager ? 'manager' : deputyRightsOf(db, actor).includes('overtime') && !self && routedToDeputy(db, item.createdAt, now) ? 'deputy' : fail('FORBIDDEN');
  if (item.version !== expectedVersion) return fail('CONFLICT');
  const system = item.origin === 'early-start' || item.origin === 'off-hours';
  const shiftStart = startAt(db, item.employeeId, item.shiftStart);
  if ((decision === 'changed') !== (until !== null) || (decision === 'changed' && (system || until! <= item.from || until! > dayLimit(shiftStart)))
    || ((decision === 'rejected' || self) && !note) || (note !== null && note.length > 500)) return fail('INVALID_INPUT');
  const head = effectiveHead(db, item.employeeId), open = !!head && head.action !== 'end' && head.first === item.shiftStart;
  const due = open ? dueOf(db, item.employeeId, item.shiftStart, now, { caseId, status: decision as OvertimeStatus, until: until as number | null, at: now }) : null;
  const closes = !!due && due.at <= now;
  run(db, `INSERT INTO overtime_decisions(studio_id,case_id,version,decision,until_at,decided_by,self_review,comment,decided_at,decided_as,settings_version,closed_shift,command_id)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`, STUDIO_ID, caseId, expectedVersion + 1, decision as string, until as number | null, actor, self ? 1 : 0, note, now, role,
    role === 'deputy' ? settingVersion(db, 'roles.deputies') : null, closes ? 1 : 0, commandId);
  // A rejection after the end in effect, or a changed end already in the past, closes the shift at the moment of the decision.
  if (closes) closeShift(db, item.employeeId, due!, now, true);
  return caseById(db, caseId)!;
}

const closureOf = (db: Sqlite, employee: string, version: number) => one<{ closed_at: number; due_at: number; basis: ClosureBasis; late: number; paused: number }>(db,
  `SELECT c.closed_at,c.due_at,c.basis,c.late,(SELECT count(*) FROM shift_auto_pauses p WHERE p.studio_id=c.studio_id AND p.employee_id=c.employee_id AND p.end_version=c.end_version) paused
   FROM shift_auto_closures c WHERE c.studio_id=? AND c.employee_id=? AND c.end_version=?`, STUDIO_ID, employee, version);
/** True when this end mark was written by the system (§3.3 race: a manual close a moment later is not an error). */
export const autoClosed = (db: Sqlite, employee: string, version: number) => !!closureOf(db, employee, version);

/** What the employee's screen needs: plan, due close, warning, reasons, own cases and the last automatic close. */
export function controlView(db: Sqlite, employee: string, now: number): ShiftControlView {
  const calendar = calendarSettings(db), day = berlinDate(now), rule = dayRule(day, calendar);
  const today = rule.kind === 'workday' ? { workday: true, start: berlinInstant(day, rule.start), end: berlinInstant(day, rule.end), holiday: null }
    : { workday: false, start: null, end: null, holiday: rule.why === 'holiday' ? rule.holiday ?? null : rule.why === 'closed' ? rule.label ?? null : null };
  const head = effectiveHead(db, employee), open = !!head && head.action !== 'end';
  const common = { today, warningMinutes: readSetting(db, 'shifts.warning-minutes') as number, startReminderMinutes: readSetting(db, 'shifts.start-reminder-minutes') as number,
    sound: readSetting(db, 'shifts.warning-sound') === 'on', reasons: [...readSetting(db, 'shifts.overtime-reasons') as readonly OvertimeReason[]], arbzg: [] as ShiftControlView['arbzg'] };
  if (open) {
    const plan = planOf(db, employee, head.first);
    return { ...common, plan: plan ? { kind: plan.kind, day: plan.berlin_day, start: plan.planned_start, end: plan.planned_end } : { kind: 'legacy', day, start: null, end: null },
      due: dueOf(db, employee, head.first, now), cases: casesOf(db, employee, head.first), lastClosure: null, latestUntil: dayLimit(startAt(db, employee, head.first)) };
  }
  const raw = one<{ v: number | null }>(db, "SELECT max(version) v FROM shift_events WHERE employee_id=? AND kind='end'", employee)?.v ?? null;
  const closure = raw === null ? undefined : closureOf(db, employee, raw);
  return { ...common, plan: today.workday ? { kind: 'workday', day, start: today.start, end: today.end } : null, due: null,
    cases: head ? casesOf(db, employee, head.first) : [], latestUntil: null,
    lastClosure: closure ? { at: closure.closed_at, dueAt: closure.due_at, basis: closure.basis, late: closure.late === 1, pausedServices: closure.paused } : null };
}
