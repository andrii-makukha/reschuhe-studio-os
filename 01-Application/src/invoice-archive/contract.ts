import type { AccessLocale } from '@/staff-access/access-contract';
import type { ReceptionDocument } from '@/reception-documents/contract';
import type { TaxGroup } from '@/service-pricing/pricing-contract';

export interface ArchiveEntry {
  id:string; orderId:string; number:string; orderNumber:string; customerNumber:string;
  payer:string; issuedAt:number; grossCents:number; revisions:number;
}
export interface ArchivePage { entries:ArchiveEntry[]; more:boolean }
export interface ArchiveFilter { query:string; from:string; until:string; correctedOnly:boolean }
export interface InvoicePdfRef { orderId:string; invoiceId:string; correctionId?:string; number:string }
export interface BillingLine {
  id:string; nameDe:string; nameRu:string; quantity:number; rateBps:number; netCents:number; taxCents:number; grossCents:number;
}
export interface BillingDetails {
  payer:string; address:string[]; lines:BillingLine[]; netCents:number; grossCents:number; taxes:TaxGroup[];
}
export interface InvoiceChange {
  field:'payer'|'address'|'price'; lineId:string|null; before:string; after:string;
}
export interface CorrectionEntry {
  id:string; number:string; locale:AccessLocale; issuedAt:number; reason:string; employee:string; revision:number;
  grossCents:number; previousNumber:string|null; changes:InvoiceChange[];
}
export interface CorrectionSnapshot extends CorrectionEntry {
  billing:BillingDetails; paidCents:number;
}
export interface InvoiceArchiveDetail {
  original:ReceptionDocument; orderId:string; billing:BillingDetails; paidCents:number; paymentVersion:number; corrections:CorrectionEntry[];
}
