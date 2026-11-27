'use client';
import {useCallback,useEffect,useState} from 'react';
import {Button} from '@/components/ui/controls';
import {CustomerWorkspaceLink as Link} from '@/customer-workspace/customer-workspace-link';
import {useLocalization} from '@/localization/localization-provider';
import {documentDate,documentMoney} from '@/reception-documents/contract';
import {useDocumentRequest} from '@/reception-documents/use-documents';
import {useStaffAccess} from '@/staff-access/access-provider';
import type {InvoiceArchiveDetail,InvoicePdfRef} from './contract';
import {CorrectionForm} from './correction-form';
import {InvoicePdfViewer} from './pdf-viewer';
import {archiveText} from './text';
import './archive.css';

export function InvoiceDetail({invoiceId,orderId}:{invoiceId:string;orderId?:string}){
  const {locale}=useLocalization(),m=archiveText[locale],request=useDocumentRequest('invoice-archive'),{hasPermission}=useStaffAccess();
  const [detail,setDetail]=useState<InvoiceArchiveDetail|null>(null),[file,showFile]=useState<InvoicePdfRef|null>(null),[form,setForm]=useState(false);
  const [notice,setNotice]=useState<''|'error'|'saved'|'conflict'>(''),[attempt,setAttempt]=useState(0);
  const read=useCallback(async():Promise<InvoiceArchiveDetail>=>(await (await request({action:'detail',invoiceId,orderId})).json()).data,[request,invoiceId,orderId]);
  useEffect(()=>{let active=true;read().then(data=>{if(active)setDetail(data);}).catch(()=>{if(active)setNotice('error');});return()=>{active=false;};},[read,attempt]);
  function reconcile(conflict:boolean){setForm(false);setDetail(null);showFile(null);setNotice(conflict?'conflict':'saved');setAttempt(n=>n+1);}
  if(!detail)return <p role={notice==='error'?'alert':'status'}>{notice==='error'?m.error:m.loading} {notice==='error'&&<Button variant="secondary" onClick={()=>{setNotice('');setAttempt(n=>n+1);}}>{m.retry}</Button>}</p>;
  const {original,billing,corrections,paidCents}=detail,ref={invoiceId,orderId:detail.orderId,number:original.number};
  const money=(n:number)=>documentMoney(n,locale);
  return <section className="panel invoice-detail" aria-label={m.history} data-testid="invoice-detail">
    <div className="archive-heading"><div><h2>{original.number}</h2><p>{documentDate(original.issuedAt,locale)} · {original.customerNumber}</p></div>
      {!orderId&&<Link href={'/orders/'+detail.orderId}>{original.orderNumber} ↗</Link>}</div>
    <h3>{m.current}</h3><p>{billing.payer}{billing.address.length>0&&' · '+billing.address.join(', ')}</p>
    <dl className="archive-amounts">{([[m.total,billing.grossCents],[m.paid,paidCents],[m.due,Math.max(0,billing.grossCents-paidCents)],...(paidCents>billing.grossCents?[[m.credit,paidCents-billing.grossCents] as const]:[])] as const).map(([label,n])=><div key={label}><dt>{label}</dt><dd>{money(n)}</dd></div>)}</dl>
    <div className="archive-actions"><Button variant="secondary" onClick={()=>showFile(ref)}>{m.sourcePdf}</Button>
      {hasPermission('invoices:correct')&&!orderId&&!form&&<Button onClick={()=>{setForm(true);setNotice('');showFile(null);}}>{m.add}</Button>}</div>
    {form&&<CorrectionForm detail={detail} onSaved={reconcile} onCancel={()=>setForm(false)}/>}
    {notice&&<p role={notice==='saved'?'status':'alert'}>{m[notice]}</p>}
    <h3>{m.corrections}</h3>
    {!corrections.length&&<p>{m.noCorrections}</p>}
    {corrections.map(c=><article className="archive-row" key={c.id} aria-label={c.number}>
      <div><strong>{c.number}</strong><p>{documentDate(c.issuedAt,locale)} · {c.locale.toUpperCase()} · {c.employee}</p>
        {c.changes.map(change=>{
          const service=billing.lines.find(l=>l.id===change.lineId);
          const name=service?(locale==='de'?service.nameDe:service.nameRu):m[change.field];
          const display=(value:string)=>change.field==='price'?money(Number(value)):value.replaceAll('\n',', ')||'—';
          return <p key={change.field}><b>{name}</b> · {m.before} {display(change.before)} · {m.after} {display(change.after)}</p>;
        })}
        <p>{m.reason} · {c.reason}</p>{c.previousNumber&&<p>{m.previous} · {c.previousNumber}</p>}</div>
      <div><strong>{money(c.grossCents)}</strong><div className="archive-actions">
        <Button variant="secondary" onClick={()=>showFile({...ref,number:c.number,correctionId:c.id})}>{m.correctionPdf}</Button>
        <Button variant="ghost" onClick={()=>showFile(ref)}>{m.sourcePdf}</Button></div></div>
    </article>)}
    {file&&<InvoicePdfViewer key={file.correctionId??file.invoiceId} file={file} onOriginal={()=>showFile(ref)} onClose={()=>showFile(null)}/>}
  </section>;
}
