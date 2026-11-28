import type { AccessLocale } from '@/staff-access/access-contract';
import type { PaymentSource } from '@/reception-documents/contract';

export type RegisterKind = 'invoice' | 'correction' | 'confirmation';
export interface RegisterPeriod { from: string; until: string }
export interface RegisterAmounts { net: number; vat: number; gross: number }
export interface RegisterRow {
  id: string;
  kind: RegisterKind;
  number: string;
  orderId: string;
  orderNumber: string;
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
  rows: RegisterRow[];
  totals: RegisterAmounts & { received: number };
  version: string;
}
