import type { OvertimeReason } from '@/settings/settings-registry';

/** F74: the shift control as the employee's screen sees it. Times are UTC milliseconds. */
export type OvertimeOrigin = 'request' | 'extension' | 'early-start' | 'off-hours';
export type OvertimeStatus = 'pending' | 'approved' | 'changed' | 'rejected';
export type ClosureBasis = 'planned-end' | 'overtime-end' | 'pending-until' | 'rejected-overtime' | 'off-hours-limit';
export type DecisionRole = 'manager' | 'deputy';

export interface OvertimeCase {
  id: string; employeeId: string; employeeName: string; shiftStart: number; origin: OvertimeOrigin; from: number; until: number;
  reasonCode: string | null; reasonText: string | null; createdAt: number; status: OvertimeStatus; version: number;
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
}

export interface OvertimeRequestCommand { action: 'overtime'; until: number; reason: string; text: string | null; commandId: string }
export interface OvertimeDecisionCommand {
  action: 'decide'; caseId: string; decision: OvertimeStatus & ('approved' | 'rejected' | 'changed'); until: number | null; comment: string | null;
  expectedVersion: number; commandId: string;
}
