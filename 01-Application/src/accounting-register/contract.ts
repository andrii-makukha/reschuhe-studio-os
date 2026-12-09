import type { AccessLocale } from '@/staff-access/access-contract';
import type { PaymentSource } from '@/reception-documents/contract';

// Owner decision 08.12.2026 (t10): the accountant's register covers the studio's private customers only.
// Organisations are added later by widening this list (a leadership setting from F73), not by changing the query.
export type RegisterChannel = 'B2C' | 'B2B';
export const REGISTER_CHANNELS: readonly RegisterChannel[] = ['B2C'];

export type RegisterKind = 'invoice' | 'correction' | 'confirmation';
export interface RegisterPeriod { from: string; until: string }
export interface RegisterAmounts { net: number; vat: number; gross: number }
export interface RegisterRow {
  id: string;
  kind: RegisterKind;
  number: string;
  orderId: string;
  orderNumber: string;
  customerKind: RegisterChannel;
  payer: string;
  issuedAt: number;
  locale: AccessLocale;
  invoiceId: string | null;
  invoiceNumber: string | null;
  previousNumber: string | null;
  printed: RegisterAmounts;
  effect: RegisterAmounts;
  received: number;
  source: PaymentSource | null;
}
export interface AccountingRegister extends RegisterPeriod {
  channels: readonly RegisterChannel[];
  rows: RegisterRow[];
  totals: RegisterAmounts & { received: number };
  version: string;
}
