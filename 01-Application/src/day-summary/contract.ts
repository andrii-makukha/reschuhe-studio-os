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
export interface DaySummary {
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
}
