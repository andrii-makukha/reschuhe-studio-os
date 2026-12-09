import { formatCurrency, formatDate } from '@/localization/formatting';
import type { AccessLocale } from '@/staff-access/access-contract';
import type { TaxGroup } from '@/service-pricing/pricing-contract';

// Owner decision 08.12.2026: no advance payments. Full prepayment at reception or full payment at pickup.
// Documents issued earlier with an advance stay readable, and their remainder is closed with 'paid'.
export type PaymentChoice = 'invoice' | 'paid';
export type PaymentSource = 'till' | 'bank';
export type DocumentKind = 'invoice' | 'confirmation';

export interface IssuerProfile {
  name: string;
  address: string;
  iban: string;
  taxId: string;
  version: number;
}
export interface DocumentEntry {
  payer: string;
  address: string[];
  id: string;
  number: string;
  kind: DocumentKind;
  locale: AccessLocale;
  issuedAt: number;
  employee: string;
  amountCents: number;
  paidCents: number;
  dueCents: number;
  source: PaymentSource | null;
  reference: string;
  version: number;
}
export interface ReceptionDocument extends DocumentEntry {
  orderNumber: string;
  customerNumber: string;
  issuer: IssuerProfile;
  invoiceNumber: string | null;
  lines: { name: string; quantity: number; grossCents: number }[];
  netCents: number;
  grossCents: number;
  taxes: readonly TaxGroup[];
}
export interface DocumentView {
  billingRevision:number;
  grossCents: number;
  payer: string;
  address: string[];
  issuer: IssuerProfile | null;
  history: DocumentEntry[];
}
export function documentMoney(cents: number, locale: AccessLocale) {
  return formatCurrency(cents/100,locale);
}
export function documentDate(at: number, locale: AccessLocale) {
  return formatDate(at,locale,{dateStyle:'medium',timeStyle:'short'});
}
