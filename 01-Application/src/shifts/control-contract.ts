import type { OvertimeReason } from '@/settings/settings-registry';

/** F74: the shift control as the employee's screen sees it. Times are UTC milliseconds. */
export type OvertimeOrigin = 'request' | 'extension' | 'early-start' | 'off-hours';
export type OvertimeStatus = 'pending' | 'approved' | 'changed' | 'rejected';
export type ClosureBasis = 'planned-end' | 'overtime-end' | 'pending-until' | 'rejected-overtime' | 'off-hours-limit';
export type DecisionRole = 'manager' | 'deputy';

export interface OvertimeCase {
  id: string; employeeId: string; employeeName: string; shiftStart: number; origin: OvertimeOrigin; from: number; until: number;
  reasonCode: string | null; reasonText: string | null;
  /** The leadership's own reason as it read when the request was made; null for a built-in reason (translated on screen). */
  reasonLabel: string | null; createdAt: number; status: OvertimeStatus; version: number;
  /** The latest decision, if any: who, when, in which role, and the new end of a changed one. */
  decision: { by: string; at: number; as: DecisionRole; until: number | null; comment: string | null } | null;
}
export interface ShiftPlan { kind: 'workday' | 'off-hours' | 'legacy'; day: string; start: number | null; end: number | null }
export interface AutoClosure { at: number; dueAt: number; basis: ClosureBasis; late: boolean; pausedServices: number }

export interface ShiftControlView {
  /** The plan of the open shift, or of today when no shift is open (null outside working days). */
  plan: ShiftPlan | null;
  /** When the open shift will close by itself and why; null without an open shift. */
  due: { at: number; basis: ClosureBasis; caseId: string | null } | null;
  /** Today's working hours when no shift is open: the "shift not started" reminder. */
  today: { workday: boolean; start: number | null; end: number | null; holiday: string | null } ;
  warningMinutes: number; startReminderMinutes: number; sound: boolean;
  reasons: OvertimeReason[];
  /** The employee's own cases of the open or the last shift. */
  cases: OvertimeCase[];
  /** The last shift closed by the system, while no new shift has started. */
  lastClosure: AutoClosure | null;
  /** The latest end an overtime request may ask for (23:59 of the shift's day). */
  latestUntil: number | null;
  /** ArbZG notes for the employee's own day (information only). */
  arbzg: ArbzgIssue[];
}

export interface OvertimeRequestCommand { action: 'overtime'; until: number; reason: string; text: string | null; commandId: string }
export interface OvertimeDecisionCommand {
  action: 'decide'; caseId: string; decision: OvertimeStatus & ('approved' | 'rejected' | 'changed'); until: number | null; comment: string | null;
  expectedVersion: number; commandId: string;
}

/** F74 §3.4: ArbZG is only computed and shown; nothing is blocked. */
export interface ArbzgThresholds { break6: number; break9: number; dailyHours: number }
export type ArbzgIssue = 'break-6' | 'break-9' | 'daily';
export function arbzgIssues(workMs: number, breakMs: number, limits: ArbzgThresholds): ArbzgIssue[] {
  const hour = 3_600_000, minute = 60_000, issues: ArbzgIssue[] = [];
  if (workMs > 9 * hour && breakMs < limits.break9 * minute) issues.push('break-9');
  else if (workMs > 6 * hour && breakMs < limits.break6 * minute) issues.push('break-6');
  if (workMs > limits.dailyHours * hour) issues.push('daily');
  return issues;
}

/** F74 §3.5: weekly and monthly review. */
export type ReviewKind = 'week' | 'month';
export type ReviewItem = 'shifts' | 'overtime' | 'corrections' | 'arbzg' | 'timesheets' | 'register' | 'weeks';
export interface ReviewRow {
  item: ReviewItem; records: number; open: number; state: 'open' | 'checked' | 'viewed' | 'reopened'; version: number; viewedOnly: boolean;
  mark: { by: string; as: DecisionRole; at: number; records: number } | null;
}
export interface ReviewView {
  kind: ReviewKind; start: string; end: string; items: ReviewRow[]; closed: boolean; closable: boolean; closureVersion: number;
  closures: { version: number; by: string; as: DecisionRole; at: number }[];
  marks: { item: ReviewItem; version: number; state: 'checked' | 'viewed'; by: string; as: DecisionRole; at: number; records: number }[];
}

/** F74 §4.2: "Attention" rows; one employee + one day + one kind is one row. */
export interface ShiftAttention {
  role: DecisionRole | null;
  cases: OvertimeCase[];
  closures: { employeeId: string; name: string; day: string; kind: 'auto' | 'late' | 'off-hours-limit' | 'paused'; count: number; at: number }[];
  arbzg: { employeeId: string; name: string; day: string; kind: ArbzgIssue; workMs: number; breakMs: number }[];
  reviews: { kind: ReviewKind; start: string; open: number }[];
  holidaysToConfirm: number | null;
  deputyDecisions: { from: string; to: string; label: string; count: number; last: number | null }[];
}

/** F74 §3.6: rows of a timesheet period. Each overtime case is one row with its status; automatic closes and days off are rows too. */
export type SheetMarkKind = OvertimeOrigin | 'auto' | 'late' | 'off-hours-limit' | 'holiday' | 'closed';
export interface SheetMark { date: string; kind: SheetMarkKind; from: number | null; until: number | null; status: OvertimeStatus | null; ms: number; label: string | null }
/**
 * Present only once the period holds a shift started under F74 (schema 41). Periods before it keep exactly their facts,
 * digest and approved PDFs; new statuses reach only new editions (owner decision 11.12.2026).
 */
/** One planned working day pattern of the period: wall-clock minutes, the planned break and the planned time without it (owner decision 13.12.2026). */
export interface PlanLine { start: number; end: number; breakMinutes: number; ms: number; days: number }
export interface TimesheetControl {
  plannedMs: number; approvedMs: number; rejectedMs: number; pendingMs: number; marks: SheetMark[]; plans: PlanLine[];
  /** Overtime still waiting for a decision: the timesheet cannot be approved until each is decided (owner decision 13.12.2026). */
  pendingCases: { id: string; date: string }[];
}
/** F74 §3.6: the leadership's hours report for a period; no money. */
export interface HoursRow { id: string; name: string; plannedMs: number | null; workMs: number; approvedMs: number; rejectedMs: number; pendingMs: number; status: string }
