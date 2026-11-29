import 'server-only';
import type {CustomerKind} from '@/customer-workspace/customer-contract';
import type {MailAttempt,MailDocument,MailRecipient,MailStatus} from '@/document-mail/contract';
import {singleMailbox} from '@/document-mail/contract';
import type {DataSettings} from '../config/data-settings';
import {one,many,type Sqlite} from '../customer-workspace/customer-repository';
import {readOrderCardPdf} from '../order-card/service';
import {fail} from '../processing/lot-request';

export function envelope(db:Sqlite,orderId:string) {
  const row=one<{channel:CustomerKind;number:string;accountAddress:string|null;accountName:string;contactAddress:string|null;contactName:string|null}>(db,`
    SELECT o.kind channel, o.display_number number, a.email_raw accountAddress, coalesce(p.display_name,g.name) accountName,
      c.email_raw contactAddress,c.display_name contactName
    FROM orders o JOIN customer_accounts a ON a.id=o.account_id
    LEFT JOIN private_customers p ON p.account_id=a.id LEFT JOIN organizations g ON g.account_id=a.id
    LEFT JOIN organization_contacts c ON c.id=o.contact_id AND c.organization_id=a.id AND c.status='active'
    WHERE o.id=? AND o.display_number IS NOT NULL`,orderId);
  if(!row)return fail('INVALID_TARGET');
  const recipients:MailRecipient[]=[];
  for(const [address,name] of [[row.contactAddress,row.contactName],[row.accountAddress,row.accountName]]){
    if(singleMailbox(address)&&name&&!recipients.some(r=>r.address.toLowerCase()===address.toLowerCase()))recipients.push({address,name});
  }
  return {channel:row.channel,orderNumber:row.number,recipients};
}
export function mailDocuments(db:Sqlite,orderId:string) {
  return many<MailDocument>(db,`SELECT id,kind,number,locale,issued_at issuedAt,NULL invoiceId FROM reception_documents WHERE order_id=?
    UNION ALL SELECT c.id,'correction',c.number,c.locale,c.issued_at,c.invoice_id FROM invoice_corrections c
    JOIN reception_documents d ON c.invoice_id=d.id WHERE d.order_id=?
    UNION ALL SELECT id,'card',number,locale,issued_at,NULL FROM customer_order_cards WHERE order_id=?
    ORDER BY issuedAt DESC,number DESC`,orderId,orderId,orderId);
}
export function attachment(db:Sqlite,settings:DataSettings,orderId:string,doc:MailDocument) {
  if(doc.kind==='card')return readOrderCardPdf(db,settings,orderId,doc.id).pdf;
  const row=doc.kind==='correction'?one<{pdf:Buffer}>(db,`SELECT c.pdf FROM invoice_corrections c JOIN reception_documents d
    ON d.id=c.invoice_id WHERE c.id=? AND d.order_id=?`,doc.id,orderId):
    one<{pdf:Buffer}>(db,'SELECT pdf FROM reception_documents WHERE id=? AND order_id=?',doc.id,orderId);
  return row?.pdf??fail('INVALID_TARGET');
}
// Only the current process can still complete an in-flight attempt. Never retry an orphan automatically.
const runtime=globalThis as typeof globalThis&{rsActiveMail?:Set<string>};
export const activeSubmissions=runtime.rsActiveMail??=new Set<string>();
export function visibleStatus(state:MailStatus,id:string,instance:string,active:string):MailStatus {
  return state==='submitting'&&(instance!==active||!activeSubmissions.has(id))?'unknown':state;
}
const attemptTables=['document_mail','pickup_mail','mailbox_checks'] as const;
export type AttemptTable=typeof attemptTables[number];
export function otherAttempt(db:Sqlite,id:string,own:AttemptTable) {
  return attemptTables.some(table=>table!==own&&one(db,'SELECT 1 FROM '+table+' WHERE id=?',id));
}
export function history(db:Sqlite,orderId:string,instance:string):MailAttempt[] {
  type Row=Omit<MailAttempt,'counts'|'automatic'>&{instance:string;rawCounts:string|null;auto:number|null;noticeText:string|null};
  return many<Row>(db,`SELECT id,documentId,number,kind,recipient,sender,locale,subject,employee,at,status,instance,rawCounts,auto,noticeText
    FROM (SELECT m.rowid position,m.id AS id,m.document_id documentId,m.number,m.kind,m.recipient,m.sender,
    m.locale,m.subject,e.display_name employee,m.created_at at,m.state status,m.instance,NULL rawCounts,NULL auto,m.body_text noticeText
    FROM document_mail m JOIN employee_accounts e ON e.id=m.actor_id WHERE m.order_id=?
    UNION ALL SELECT m.rowid,m.id,NULL,o.display_number,'readiness',m.recipient,m.sender,m.locale,m.subject,
    e.display_name,m.created_at,m.state,m.instance,m.counts,m.automatic,m.body_text FROM pickup_mail m
    JOIN orders o ON o.id=m.order_id JOIN employee_accounts e ON e.id=m.actor_id WHERE m.order_id=?
    UNION ALL SELECT m.rowid,m.id,NULL,o.display_number,'check',m.sender,m.sender,m.locale,m.subject,
    e.display_name,m.created_at,m.state,m.instance,NULL,NULL,m.body_text FROM mailbox_checks m
    JOIN orders o ON o.id=m.order_id JOIN employee_accounts e ON e.id=m.actor_id WHERE m.order_id=?
    ) ORDER BY at DESC,position DESC,id DESC`,orderId,orderId,orderId)
    .map(({instance:started,status,rawCounts,auto,noticeText,...item})=>({...item,status:visibleStatus(status,item.id,started,instance),
      ...(rawCounts?{counts:JSON.parse(rawCounts),automatic:auto===1}:{}),...(noticeText?{bodyText:noticeText}:{})}));
}
