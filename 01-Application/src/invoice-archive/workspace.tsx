'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Button,Checkbox,PageHeader,TextInput} from '@/components/ui/controls';
import {CustomerWorkspaceLink as Link} from '@/customer-workspace/customer-workspace-link';
import {useLocalization} from '@/localization/localization-provider';
import {documentDate,documentMoney} from '@/reception-documents/contract';
import {useDocumentRequest} from '@/reception-documents/use-documents';
import {useStaffAccess} from '@/staff-access/access-provider';
import type {ArchiveEntry,ArchiveFilter,ArchivePage} from './contract';
import {InvoiceDetail} from './invoice-detail';
import {archiveText} from './text';
import {AccountingRegisterWorkspace} from '@/accounting-register/workspace';
import {registerText} from '@/accounting-register/text';

const initial:ArchiveFilter={query:'',from:'',until:'',correctedOnly:false};
function InvoiceList(){
  const {locale}=useLocalization(),m=archiveText[locale],request=useDocumentRequest('invoice-archive');
  const [draft,setDraft]=useState(initial),[filter,setFilter]=useState(initial),[result,setResult]=useState<ArchivePage|null>(null);
  const [busy,setBusy]=useState(true),[error,setError]=useState<''|'error'|'dateError'>(''),sequence=useRef({value:0});
  const load=useCallback(async(active:ArchiveFilter,tail?:ArchiveEntry)=>{
    const turn=++sequence.current.value;
    const payload={action:'list',...active,beforeTime:tail?.issuedAt??null,beforeId:tail?.id??null};
    await request(payload).then(response=>response.json()).then(({data}:{data:ArchivePage})=>{
      if(sequence.current.value===turn)setResult(previous=>({more:data.more,entries:tail?[...(previous?.entries??[]),...data.entries]:data.entries}));
    }).catch(()=>{if(sequence.current.value===turn)setError('error');}).finally(()=>{if(sequence.current.value===turn)setBusy(false);});
  },[request]);
  useEffect(()=>{const current=sequence.current;void load(filter);return()=>{current.value++;};},[load,filter]);
  function apply(input:ArchiveFilter){
    if(input.from&&input.until&&input.from>input.until){setError('dateError');return;}
    setBusy(true);setError('');setResult(null);setFilter({...input});
  }
  return <section className="panel archive-list"><form className="archive-filter" onSubmit={e=>{e.preventDefault();apply(draft);}}>
    <label>{m.find}<TextInput type="search" maxLength={160} value={draft.query} onChange={e=>setDraft({...draft,query:e.target.value})}/></label>
    <label>{m.from}<TextInput type="date" value={draft.from} onChange={e=>setDraft({...draft,from:e.target.value})}/></label>
    <label>{m.until}<TextInput type="date" value={draft.until} onChange={e=>setDraft({...draft,until:e.target.value})}/></label>
    <Checkbox checked={draft.correctedOnly} label={m.correctedOnly} onChange={e=>setDraft({...draft,correctedOnly:e.target.checked})}/>
    <div className="archive-actions"><Button type="submit">{m.filter}</Button><Button variant="ghost" onClick={()=>{setDraft(initial);apply(initial);}}>{m.reset}</Button></div></form>
    {error&&<p role="alert">{m[error]} {error==='error'&&<Button variant="secondary" onClick={()=>apply(filter)}>{m.retry}</Button>}</p>}
    {busy&&<p role="status">{m.loading}</p>}
    {result?.entries.map(row=><article className="archive-row" key={row.id}><div><Link href={'/invoices/'+row.id}>{row.number}</Link>
      <p>{row.orderNumber} · {row.customerNumber} · {row.payer}</p></div>
      <div><strong>{documentMoney(row.grossCents,locale)}</strong><p>{documentDate(row.issuedAt,locale)}{row.revisions>0&&' · '+m.corrections+' '+row.revisions}</p></div></article>)}
    {!busy&&result&&!result.entries.length&&<p>{filter.query||filter.correctedOnly||filter.from||filter.until?m.noMatch:m.empty}</p>}
    {result?.more&&<Button variant="secondary" disabled={busy} onClick={()=>{setBusy(true);setError('');void load(filter,result.entries.at(-1));}}>{m.more}</Button>}
  </section>;
}
export function InvoiceArchive({invoiceId}:{invoiceId?:string}){
  const {locale}=useLocalization(),m=archiveText[locale],{session,hasPermission,transportSuspended}=useStaffAccess();
  if(!session||transportSuspended||!hasPermission('workspace:invoices'))return null;
  const register=registerText[locale];
  if(invoiceId==='register')return <div key={session.contextId} className="invoice-workspace"><PageHeader title={register.title}
    action={<Link href="/invoices">{register.archive}</Link>}/><AccountingRegisterWorkspace/></div>;
  return <div key={session.contextId} className="invoice-workspace"><PageHeader title={m.title} action={invoiceId?<Link href="/invoices">{m.back}</Link>:
    <Link href="/invoices/register" className="button button-secondary">{register.title}</Link>}/>
    {invoiceId?<InvoiceDetail key={invoiceId} invoiceId={invoiceId}/>:<InvoiceList/>}</div>;
}
