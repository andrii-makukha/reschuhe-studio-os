import 'server-only';
import type { ArchiveEntry, ArchivePage } from '@/invoice-archive/contract';
import type { Sqlite, SqlValue } from '../customer-workspace/customer-repository';
import { documentField, documentId } from '../reception-documents/document-access';
import { fail, keys, type Input } from '../processing/lot-request';
import { berlinDayBounds } from '@/shifts/berlin-calendar';

function dateBound(value:unknown, edge:0|1) {
  if(value==='')return null;
  if(typeof value!=='string')return fail('INVALID_INPUT');
  try{return berlinDayBounds(value)[edge];}catch{return fail('INVALID_INPUT');}
}
export function listInvoices(db:Sqlite,input:Input):ArchivePage {
  keys(input,['action','query','from','until','correctedOnly','beforeTime','beforeId']);
  const query=documentField(input.query,160).normalize('NFC').toLowerCase();
  const from=dateBound(input.from,0),until=dateBound(input.until,1);
  if(from!==null && until!==null && from>=until || typeof input.correctedOnly!=='boolean')return fail('INVALID_INPUT');
  const conditions=["d.kind='invoice'"],params:SqlValue[]=[];
  if(from!==null){conditions.push('d.issued_at>=?');params.push(from);}
  if(until!==null){conditions.push('d.issued_at<?');params.push(until);}
  if(input.correctedOnly)conditions.push('c.id IS NOT NULL');
  if(input.beforeTime!==null || input.beforeId!==null) {
    if(typeof input.beforeTime!=='number'||!Number.isSafeInteger(input.beforeTime)||input.beforeTime<0)return fail('INVALID_INPUT');
    conditions.push('(d.issued_at,d.id)<(?,?)');params.push(input.beforeTime,documentId(input.beforeId));
  }
  if(query) {
    db.function('archive_fold',{deterministic:true},value=>typeof value==='string'?value.normalize('NFC').toLowerCase():'');
    conditions.push(`(instr(archive_fold(d.number || ' ' || json_extract(d.snapshot,'$.orderNumber') || ' ' ||
      json_extract(d.snapshot,'$.customerNumber') || ' ' || json_extract(d.snapshot,'$.payer')),?)>0 OR EXISTS(
      SELECT 1 FROM invoice_corrections h WHERE h.invoice_id=d.id AND instr(archive_fold(h.number || ' ' || json_extract(h.snapshot,'$.billing.payer')),?)>0))`);
    params.push(query,query);
  }
  const rows=db.prepare<SqlValue[],ArchiveEntry>(`SELECT d.id,d.order_id orderId,d.number,d.issued_at issuedAt,
    json_extract(d.snapshot,'$.orderNumber') orderNumber,json_extract(d.snapshot,'$.customerNumber') customerNumber,
    coalesce(json_extract(c.snapshot,'$.billing.payer'),json_extract(d.snapshot,'$.payer')) payer,
    coalesce(json_extract(c.snapshot,'$.grossCents'),json_extract(d.snapshot,'$.grossCents')) grossCents,coalesce(c.revision,0) revisions
    FROM reception_documents d LEFT JOIN invoice_corrections c ON c.id=(SELECT id FROM invoice_corrections WHERE invoice_id=d.id ORDER BY revision DESC LIMIT 1)
    WHERE ${conditions.join(' AND ')} ORDER BY d.issued_at DESC,d.id DESC LIMIT 26`).all(...params);
  return {entries:rows.slice(0,25),more:rows.length>25};
}
