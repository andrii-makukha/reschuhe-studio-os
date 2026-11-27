import 'server-only';
import type { BillingDetails, CorrectionEntry, CorrectionSnapshot, InvoiceArchiveDetail } from '@/invoice-archive/contract';
import type { ReceptionDocument } from '@/reception-documents/contract';
import type { CommercialSnapshot } from '@/service-pricing/pricing-contract';
import { one, type Sqlite } from '../customer-workspace/customer-repository';
import { fail } from '../processing/lot-request';

export function latestCorrection(db:Sqlite, orderId:string):CorrectionSnapshot|null {
  const row=one<{snapshot:string}>(db,`SELECT c.snapshot FROM invoice_corrections c JOIN reception_documents d ON d.id=c.invoice_id
    WHERE d.order_id=? AND d.kind='invoice' ORDER BY c.revision DESC LIMIT 1`,orderId);
  return row?JSON.parse(row.snapshot):null;
}
function originalBilling(doc:ReceptionDocument, accepted:CommercialSnapshot):BillingDetails {
  return {payer:doc.payer,address:doc.address,netCents:doc.netCents,grossCents:doc.grossCents,taxes:[...doc.taxes],
    lines:accepted.lines.map(({id,nameDe,nameRu,quantity,rateBps,netCents,taxCents,grossCents})=>({id,nameDe,nameRu,quantity,rateBps,netCents,taxCents,grossCents}))};
}
export function invoiceState(db:Sqlite, invoiceId:string, orderScope:string|null):InvoiceArchiveDetail {
  const row=one<{order_id:string;snapshot:string;accepted:string}>(db,`SELECT d.order_id,d.snapshot,a.snapshot_json accepted FROM reception_documents d
    JOIN commercial_acceptances a ON a.id=d.acceptance_id WHERE d.id=? AND d.kind='invoice'`,invoiceId);
  if(!row || orderScope!==null && row.order_id!==orderScope)return fail('INVALID_TARGET');
  const original:ReceptionDocument=JSON.parse(row.snapshot);
  const corrections=db.prepare<[string],Omit<CorrectionEntry,'changes'>&{edits:string}>(`SELECT id,number,locale,issued_at issuedAt,reason,revision,
    json_extract(snapshot,'$.employee') employee,json_extract(snapshot,'$.grossCents') grossCents,
    json_extract(snapshot,'$.changes') edits,json_extract(snapshot,'$.previousNumber') previousNumber FROM invoice_corrections WHERE invoice_id=? ORDER BY revision DESC`).all(invoiceId).map(({edits,...entry}):CorrectionEntry=>({...entry,changes:JSON.parse(edits)}));
  const head=one<{paid:number;version:number}>(db,'SELECT paid_cents paid,version FROM reception_documents WHERE order_id=? ORDER BY version DESC LIMIT 1',row.order_id)!;
  return {orderId:row.order_id,original,corrections,paidCents:head.paid,paymentVersion:head.version,
    billing:corrections.length?latestCorrection(db,row.order_id)!.billing:originalBilling(original,JSON.parse(row.accepted))};
}
