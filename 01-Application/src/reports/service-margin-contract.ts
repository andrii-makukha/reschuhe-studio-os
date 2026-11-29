export type MarginChannel = 'all' | 'private' | 'club';
export interface MarginAmounts {
  orderCount: number;
  netCents: number;
  initialCents: number | null;
  reworkLaborCents: number | null;
  reworkMaterialCents: number | null;
  marginCents: number | null;
  /** Fraction of total net sales, e.g. 0.25 for 25%. */
  rate: number | null;
  /** Closed orders in this group with incomplete direct cost attribution. */
  incompleteOrders: number;
}
export interface MarginOrder extends MarginAmounts {
  orderId: string;
  orderNumber: string;
  closedAt: number;
  period: 'previous' | 'current';
}
export interface ServiceMargin {
  serviceId: string;
  nameDe: string;
  nameRu: string;
  previous: MarginAmounts;
  current: MarginAmounts;
  orders: MarginOrder[];
}
export interface MarginWeek { from: string; through: string }
export interface ServiceMarginReport {
  previousWeek: MarginWeek;
  currentWeek: MarginWeek;
  latestWeek: string;
  channel: MarginChannel;
  previous: MarginAmounts;
  current: MarginAmounts;
  services: ServiceMargin[];
}
export interface MarginReturn {
  id: string;
  occurredAt: number;
  position: number;
  part: number;
  reason: string;
  instruction: string;
  work: { startedAt: number; endedAt: number; workMs: number }[];
  materials: { nameDe: string; nameRu: string; at: number; hundredthsMl: number }[];
}
export interface MarginReturns { returns: MarginReturn[] }
