import type { OrderUnit } from '@/order-workspace/order-contract';

export const dayStages = ['intake', 'working', 'review', 'rework', 'ready'] as const;
export type DayStage = typeof dayStages[number];
export interface DayLot {
  id: string;
  orderId: string;
  orderNumber: string;
  category: string;
  unit: OrderUnit;
  quantity: number;
  stage: DayStage;
  assignee: string | null;
  dueDate: string | null;
  overdue: boolean;
  reason: string | null;
  instruction: string | null;
  services: { nameDe: string; nameRu: string }[];
  hold: { kind: 'stopped' | 'await-client'; note: string } | null;
}
export interface DayShift {
  id: string;
  name: string;
  state: 'working' | 'onBreak';
  start: number;
  activeOrder: { id: string; number: string } | null;
}
export interface ShiftPlanSpan {
  start: number;
  end: number;
  kind: 'shift' | 'break' | 'work' | 'general' | 'booking';
  itemId: string | null;
  orderNumber: string | null;
}
export interface ShiftPlanWorker {
  id: string;
  name: string;
  status: 'available' | 'onBreak' | 'order' | 'general' | 'reserved';
  spans: ShiftPlanSpan[];
}
export interface ShiftPlanOrder {
  itemId: string;
  position: number;
  orderId: string;
  orderNumber: string;
  dueDate: string | null;
  risk: 'overdue' | 'atRisk' | 'scheduled' | 'unknown';
  reason: 'overdue' | 'shortfall' | 'hold' | 'drying' | 'review' | 'intake' | 'covered' | 'noEstimate' | 'noReservation';
  /** Remaining estimated service time across this item's outstanding physical lots. */
  neededMinutes: number | null;
  /** Usable minutes from this item's own reservations, respecting ownership and concurrent physical lots. */
  bookedMinutes: number | null;
  candidateIds: string[];
}
export interface ShiftPlanDryBox {
  name: string;
  capacity: number;
  occupied: number;
  free: number;
  /** Drying sessions are exclusive. Remaining physical space can still be unavailable for loading. */
  bookable: number;
  outOfOrder: boolean;
  orderNumber: string | null;
}
export interface ShiftPlan {
  from: number;
  until: number;
  workers: ShiftPlanWorker[];
  orders: ShiftPlanOrder[];
  dryBox: ShiftPlanDryBox | null;
}
export interface DaySummary {
  shiftPlan: ShiftPlan;
  today: string;
  observedAt: number;
  /** Current physical lots awaiting handover, including carry-over from earlier days. */
  lots: DayLot[];
  /** Current open shifts from the corrected ledger, including carry-over. */
  openShifts: DayShift[];
  /** Actual handovers today in Europe/Berlin, in their original physical units. */
  issuedToday: Record<OrderUnit, number>;
  pendingCorrections: number;
  stockDifferencesToday: number;
  /** F78: sign-in paused after too many wrong passwords on the sign-in screen, last 7 days, newest first. */
  signInPauses: DaySignInPause[];
}
/** F78: one pause of password sign-in; the newest may still be running, and the leadership may have ended it early. */
export interface DaySignInPause { at: number; attempts: number; profiles: string[]; unknown: number; active: boolean; until: number; cleared: { by: string; at: number; reason: string } | null }
