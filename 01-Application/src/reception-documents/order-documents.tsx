'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Checkbox, Select, TextInput } from '@/components/ui/controls';
import { CustomerWorkspaceLink as Link } from '@/customer-workspace/customer-workspace-link';
import { useLocalization } from '@/localization/localization-provider';
import { parseMoneyInput } from '@/service-pricing/money-calculation';
import { useStaffAccess } from '@/staff-access/access-provider';
import type { AccessLocale } from '@/staff-access/access-contract';
import { documentDate, documentMoney, type DocumentEntry, type DocumentView, type PaymentChoice, type PaymentSource } from './contract';
import {InvoiceDetail} from '@/invoice-archive/invoice-detail';
import {archiveText} from '@/invoice-archive/text';
import {mailText} from '@/document-mail/text';
import { documentText } from './text';
import { useDocumentRequest } from './use-documents';
import './reception-documents.css';

function OrderDocumentPanel({orderId,onMail}:{orderId:string;onMail:(id:string)=>void}) {
  const {locale}=useLocalization(), m=documentText[locale], {hasPermission}=useStaffAccess(),request=useDocumentRequest();
  const [view,setView]=useState<DocumentView|null>(null),[choice,setChoice]=useState<PaymentChoice|''>(''),[lang,setLang]=useState<AccessLocale>('de');
  const [source,setSource]=useState<PaymentSource|''>(''),[reference,setReference]=useState(''),[value,setValue]=useState(''),[verified,setVerified]=useState(false);
  const [openInvoice,setOpenInvoice]=useState<string|null>(null);
  const [adding,setAdding]=useState(false),[busy,setBusy]=useState(false),[notice,setNotice]=useState<''|'error'|'conflict'|'details'|'created'>('');
  const retry=useRef<{body:string;id:string}|null>(null), lock=useRef(false);
  const read=useCallback(async():Promise<DocumentView>=>(await (await request({action:'view',orderId})).json()).data,[request,orderId]);
  async function load() {setView(await read());}
  useEffect(()=>{let current=true;read().then(data=>{if(current)setView(data);}).catch(()=>{if(current)setNotice('error');});return ()=>{current=false;};},[read]);
  const money=(n:number)=>documentMoney(n,locale),latest=view?.history[0],already=latest?.paidCents??0,due=Math.max(0,(view?.grossCents??0)-already),a=archiveText[locale];
  let amount=choice==='paid'?due:0;
  if(choice==='advance') {try{amount=parseMoneyInput(value);}catch{amount=0;}}
  const validAmount=choice!=='advance'||(amount>0 && amount<due), pays=choice==='advance'||choice==='paid';
  function select(next:PaymentChoice|'') {setChoice(next);setSource('');setVerified(false);setValue('');setReference('');setNotice('');}
  async function issue() {
    if(lock.current || !view?.issuer || !choice || !validAmount || (pays && (!verified || !source))) return;
    lock.current=true;setBusy(true);setNotice('');
    const body={action:'issue',orderId,...(view.billingRevision?{billingRevision:view.billingRevision}:{}),version:latest?.version??0,choice,locale:lang,amount,source:pays?source:null,reference:pays?reference:'',confirmed:pays&&verified};
    const encoded=JSON.stringify(body);
    if(retry.current?.body!==encoded)retry.current={body:encoded,id:crypto.randomUUID()};
    try{
      await request({...body,commandId:retry.current.id});
      await load();select('');setAdding(false);setNotice('created');retry.current=null;
    }catch(e){const code=e instanceof Error?e.message:'';
      if(code==='CONFLICT'){await load().catch(()=>{});select('');setAdding(false);retry.current=null;}
      setNotice(code==='CONFLICT'?'conflict':code==='INVALID_TARGET'?'details':'error');
    }finally{lock.current=false;setBusy(false);}
  }
  async function download(d:DocumentEntry) {
    if(lock.current)return;
    lock.current=true;setBusy(true);
    try{
      const blob=await (await request({id:d.id,orderId},true)).blob();
      const url=URL.createObjectURL(blob), link=document.createElement('a');link.href=url;link.download=d.number+'.pdf';document.body.append(link);
      link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch{setNotice('error');}finally{lock.current=false;setBusy(false);}
  }
  const formOpen=!latest||adding;
  return <section className="panel order-documents" id="order-documents" aria-labelledby="order-document-title" data-testid="order-documents">
    <h2 id="order-document-title">{m.title}</h2>
    {view && <>
      <p>{m.holder} · <strong>{view.payer}</strong>{view.address.length>0 && <> · {view.address.join(', ')}</>}</p>
      <dl className="doc-amounts">
        {([[view.billingRevision?a.total:m.gross,view.grossCents],[m.received,already],[m.due,due],...(already>view.grossCents?[[a.credit,already-view.grossCents] as const]:[])] as const).map(([label,n])=><div key={label}><dt>{label}</dt><dd>{money(n)}</dd></div>)}
      </dl>
      {view.history.length>0 && <div className="doc-history"><h3>{m.history}</h3>{view.history.map(d=><article key={d.id}>
        <div><strong>{m[d.kind]} · {d.number}</strong><p>{documentDate(d.issuedAt,locale)} · {d.locale.toUpperCase()} · {d.employee}</p>
          <p>{m.received} {money(d.paidCents)} · {m.due} {money(d.dueCents)}</p>
          {d.source && <p>{m[d.source]} · {money(d.amountCents)}{d.reference && ' · '+d.reference}</p>}</div>
        <div className="archive-actions"><Button disabled={busy} variant="secondary" onClick={()=>void download(d)}>{m.download}</Button>
          {hasPermission('workspace:communication')&&<a href="#order-mail" onClick={()=>onMail(d.id)}>{mailText[locale].newMail}</a>}
          {d.kind==='invoice'&&(hasPermission('workspace:invoices')?<Link href={'/invoices/'+d.id}>{a.openArchive}</Link>:
            <Button variant="ghost" aria-expanded={openInvoice===d.id} onClick={()=>setOpenInvoice(openInvoice===d.id?null:d.id)}>{a.history}</Button>)}</div>
      </article>)}</div>}
      {openInvoice&&<InvoiceDetail key={openInvoice} invoiceId={openInvoice} orderId={orderId}/>}
      {!formOpen && due>0 && hasPermission('payments:confirm') && <Button variant="secondary" onClick={()=>{setAdding(true);select('');}}>{m.next}</Button>}
      {formOpen && (view.issuer?<form onSubmit={e=>{e.preventDefault();void issue();}}>
        <fieldset className="doc-choices" disabled={busy}><legend>{m.choice}</legend>
          <p>{m.issueHint}</p><div>{(['invoice','paid','advance'] as const).filter(k=>k==='invoice'?!latest:due>0&&hasPermission('payments:confirm')).map(k=><label key={k}>
            <input type="radio" name="receipt-choice" checked={choice===k} onChange={()=>select(k)}/>{k==='invoice'?(due?m.unpaid:m.noCharge):m[k]}
          </label>)}</div>
        </fieldset>
        {choice && <div className="doc-fields" key={choice}>
          <label>{m.language}<Select value={lang} onChange={e=>setLang(e.target.value as AccessLocale)}><option value="de">Deutsch</option><option value="ru">Русский</option></Select></label>
          {choice==='advance' && <label>{m.amount} (€)<TextInput value={value} inputMode="decimal" required maxLength={32} onChange={e=>{setValue(e.target.value);setVerified(false);}}/></label>}
          {pays && <><label>{m.source}<Select value={source} required onChange={e=>{setSource(e.target.value as PaymentSource);setVerified(false);}}>
            <option value="">{m.unknown}</option><option value="till">{m.till}</option><option value="bank">{m.bank}</option></Select></label>
            <label>{m.reference}<TextInput value={reference} maxLength={100} onChange={e=>{setReference(e.target.value);setVerified(false);}}/></label></>}
          <p className="doc-preview" aria-live="polite">{validAmount ? m.received+' '+money(already+amount)+' · '+m.due+' '+money(due-amount) : value?m.amountError:''}</p>
          {pays && <Checkbox label={m.verify} checked={verified} onChange={e=>setVerified(e.target.checked)}/>}
          <div><Button type="submit" disabled={busy||!validAmount||(pays&&(!source||!verified))}>{m.issue}</Button>
          {adding && <Button variant="ghost" type="button" onClick={()=>{setAdding(false);select('');}}>{m.back}</Button>}</div>
        </div>}
      </form>:<p>{m.missing} {hasPermission('workspace:finance')&&<Link href="/settings#document-issuer">{m.settings}</Link>}</p>)}
    </>}
    {notice && <p role={notice==='created'?'status':'alert'}>{m[notice]}</p>}
    {!view && notice && <Button variant="secondary" onClick={()=>void load().catch(()=>setNotice('error'))}>{m.retry}</Button>}
  </section>;
}
export function OrderDocuments({orderId,onMail}:{orderId:string;onMail:(id:string)=>void}) {
  const {session,hasPermission,transportSuspended}=useStaffAccess();
  return session&&!transportSuspended&&hasPermission('documents:issue')?<OrderDocumentPanel key={session.contextId+orderId} onMail={onMail} orderId={orderId}/>:null;
}
