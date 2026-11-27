'use client';
import {useRef,useState} from 'react';
import {Button,Select,TextInput} from '@/components/ui/controls';
import {useLocalization} from '@/localization/localization-provider';
import {documentMoney} from '@/reception-documents/contract';
import {useDocumentRequest} from '@/reception-documents/use-documents';
import {parseMoneyInput} from '@/service-pricing/money-calculation';
import type {AccessLocale} from '@/staff-access/access-contract';
import type {InvoiceArchiveDetail} from './contract';
import {archiveText} from './text';

export function CorrectionForm({detail,onSaved,onCancel}:{detail:InvoiceArchiveDetail;onSaved:(conflict:boolean)=>void;onCancel:()=>void}){
  const {locale}=useLocalization(),m=archiveText[locale],bill=detail.billing,request=useDocumentRequest('invoice-archive');
  const [payer,setPayer]=useState(bill.payer),[address,setAddress]=useState(bill.address.join('\n')),[reason,setReason]=useState('');
  const [lineId,setLine]=useState(''),[price,setPrice]=useState(''),[lang,setLang]=useState<AccessLocale>(detail.corrections[0]?.locale??detail.original.locale);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),lock=useRef(false),retry=useRef<{key:string;id:string}|null>(null);
  const line=bill.lines.find(l=>l.id===lineId);
  let cents:number|null=null;
  if(line){try{cents=parseMoneyInput(price);}catch{/* Incomplete decimal input remains editable. */}}
  const changed=payer.trim()!==bill.payer || address.split(/\r?\n/).map(s=>s.trim()).filter(Boolean).join('\n')!==bill.address.join('\n') || !!line && cents!==null&&cents!==line.grossCents;
  const valid=changed && payer.trim() && reason.trim() && (!line||cents!==null);
  async function save(){
    if(lock.current||!valid)return;
    lock.current=true;setBusy(true);setError('');
    const body={action:'correct',invoiceId:detail.original.id,revision:detail.corrections[0]?.revision??0,paymentVersion:detail.paymentVersion,
      locale:lang,payer,address,reason,lineId:lineId||null,lineCents:cents},key=JSON.stringify(body);
    if(retry.current?.key!==key)retry.current={key,id:crypto.randomUUID()};
    try{await request({...body,commandId:retry.current.id});onSaved(false);}
    catch(e){const code=e instanceof Error?e.message:'';if(code==='CONFLICT')onSaved(true);else setError(code==='INVALID_INPUT'||code==='INVALID_TARGET'?m.invalid:m.error);}
    finally{lock.current=false;setBusy(false);}
  }
  return <form className="archive-form" onSubmit={e=>{e.preventDefault();void save();}} aria-label={m.add}>
    <label>{m.payer}<TextInput value={payer} required maxLength={180} onChange={e=>setPayer(e.target.value)}/></label>
    <label>{m.address}<textarea rows={3} maxLength={1400} value={address} onChange={e=>setAddress(e.target.value)}/></label>
    <label>{m.service}<Select aria-label={m.service} value={lineId} onChange={e=>{const id=e.target.value;setLine(id);const l=bill.lines.find(v=>v.id===id);setPrice(l?(l.grossCents/100).toFixed(2).replace('.',','):'');}}>
      <option value="">{m.keepPrice}</option>{bill.lines.map(l=><option value={l.id} key={l.id}>{locale==='de'?l.nameDe:l.nameRu} · {m.quantity} {l.quantity} · {documentMoney(l.grossCents,locale)}</option>)}</Select></label>
    {line&&<label>{m.price} (€)<TextInput value={price} inputMode="decimal" required onChange={e=>setPrice(e.target.value)}/></label>}
    <label>{m.reason}<TextInput required maxLength={300} value={reason} onChange={e=>setReason(e.target.value)}/></label>
    <label>{m.lang}<Select value={lang} onChange={e=>setLang(e.target.value as AccessLocale)}><option value="de">Deutsch</option><option value="ru">Русский</option></Select></label>
    {line&&cents!==null&&<p aria-live="polite">{m.total} · {documentMoney(bill.grossCents-line.grossCents+cents,locale)}</p>}
    {error&&<p role="alert">{error}</p>}
    <div className="archive-actions"><Button type="submit" disabled={!valid||busy}>{m.save}</Button><Button type="button" variant="ghost" disabled={busy} onClick={onCancel}>{m.cancel}</Button></div>
  </form>;
}
