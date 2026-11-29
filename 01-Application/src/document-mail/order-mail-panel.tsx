'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import {LetterPreview} from './letter-preview';
import {PickupCompose} from './pickup-compose';
import {Button,Checkbox,FormField,Select} from '@/components/ui/controls';
import {useLocalization} from '@/localization/localization-provider';
import type {Locale} from '@/localization/messages';
import {useStaffAccess} from '@/staff-access/access-provider';
import {documentDate} from '@/reception-documents/contract';
import {LocalPdfViewer} from '@/reception-documents/pdf-viewer';
import {useDocumentRequest} from '@/reception-documents/use-documents';
import {documentLetter,mailboxCheckLetter} from './letter';
import {mailText} from './text';
import type {MailAttempt,MailDocument,MailView} from './contract';
import './mail.css';

function AttachmentPreview({doc,orderId,close}:{doc:MailDocument;orderId:string;close:()=>void}){
  const {locale}=useLocalization();
  const endpoint=doc.kind==='card'?'order-card':doc.kind==='correction'?'invoice-archive':'reception-documents';
  const read=useCallback((request:ReturnType<typeof useDocumentRequest>)=>request(doc.kind==='correction'
    ?{orderId,invoiceId:doc.invoiceId,correctionId:doc.id}:{orderId,id:doc.id},true),[doc,orderId]);
  return <LocalPdfViewer title={doc.number+'.pdf'} number={doc.number} endpoint={endpoint} read={read}
    testId="mail-pdf" unavailableText={mailText[locale].unavailable} onClose={close}/>;
}
function History({items,busy,onReview,focusHistory}:{focusHistory?:boolean;items:MailAttempt[];busy:boolean;onReview:(id:string,accepted:boolean)=>void}){
  const {locale}=useLocalization(),m=mailText[locale],{hasPermission}=useStaffAccess();
  const [checked,setChecked]=useState('');
  const panel=useRef<HTMLElement>(null);
  useEffect(()=>{
    if (focusHistory && panel.current) {
      panel.current.focus({preventScroll:true});
      panel.current.scrollIntoView({block:'start',behavior:'instant'});
    }
  },[focusHistory]);
  return <section ref={panel} tabIndex={-1} data-testid="order-mail-history" className="mail-history" aria-label={m.history}><h3>{m.history}</h3>
    {items.length===0?<p className="field-help">{m.empty}</p>:items.map(item=><article key={item.id} className="mail-history-entry">
      <div><strong>{item.documentId?item.number+'.pdf':item.subject}</strong>
      {item.documentId&&<p>{item.subject}</p>}<p>{m.from} · {item.sender}</p>
      {item.counts&&<><p>{item.automatic?m.autoPickup:m.manualPickup}</p>{item.counts.map(c=><small key={c.unit} className="mail-count-line">
        {c.unit==='pair'?m.pairs:m.pieces} · {m.available} {c.available} · {m.issued} {c.issued} · {m.total} {c.total}</small>)}</>}<p>{item.recipient} · {item.locale.toUpperCase()}</p>
      <small>{documentDate(item.at,locale)} · {item.employee}</small>
      {item.bodyText&&<details className="mail-sent-copy"><summary>{m.savedText}</summary><p lang={item.locale}>{item.bodyText}</p></details>}</div><div><strong>{m[item.status]}</strong>
      {item.status==='unknown'&&<><p className="field-help">{m.reviewHint}</p>{hasPermission('workspace:finance')&&
        <><Checkbox label={m.review} checked={checked===item.id} onChange={e=>setChecked(e.target.checked?item.id:'')}/>
        {checked===item.id&&<div className="mail-actions">{[true,false].map(accepted=><Button key={String(accepted)} disabled={busy} variant="secondary"
          onClick={()=>{setChecked('');onReview(item.id,accepted);}}>{accepted?m.verifyYes:m.verifyNo}</Button>)}</div>}</>}</>}
      </div></article>)}
  </section>;
}
type Notice=''|'error'|'conflict'|'unavailable'|'notConfigured'|'reviewHint';
function MailboxCheck({view,orderId,busy,dispatch}:{view:MailView;orderId:string;busy:boolean;dispatch:(body:Record<string,unknown>)=>Promise<void>}) {
  const {locale}=useLocalization(),m=mailText[locale];
  const [repeat,setRepeat]=useState(false);
  const retry=useRef<{key:string;id:string}|null>(null);
  const last=view.history.find(it=>it.kind==='check'&&it.sender.toLowerCase()===view.sender?.toLowerCase());
  const accepted=last?.status==='accepted'||last?.status==='checkedAccepted';
  const uncertain=last?.status==='submitting'||last?.status==='unknown';
  const letter=mailboxCheckLetter(locale,view.channel,view.orderNumber);
  function send(){
    const body={action:'check-mailbox',orderId,sender:view.sender,locale,previous:last?.id??null};
    const key=JSON.stringify(body);
    if(retry.current?.key!==key)retry.current={key,id:crypto.randomUUID()};
    setRepeat(false);void dispatch({...body,commandId:retry.current.id});
  }
  return <details className="mail-sent-copy" data-testid="mailbox-check"><summary>{m.check}</summary>
    <p>{m.checkHelp}</p><p>{m.recipient} · {view.sender}</p><p>{m.subject} · {letter.subject}</p>
    {accepted&&<Checkbox label={m.checkAgain} checked={repeat} onChange={e=>setRepeat(e.target.checked)}/>}
    <Button variant="secondary" disabled={busy||uncertain||(accepted&&!repeat)} onClick={send}>{m.checkButton}</Button>
  </details>;
}
function Compose({orderId,customerHref,initialDocument,focusHistory}:{orderId:string;customerHref:string;initialDocument:string;focusHistory?:boolean}){
  const {locale}=useLocalization(),m=mailText[locale],request=useDocumentRequest('document-mail'),{hasPermission}=useStaffAccess();
  const [view,setView]=useState<MailView|null>(null),[docId,selectDoc]=useState(''),[address,to]=useState(''),[language,lang]=useState<Locale>('de');
  const [pickup,openPickup]=useState(initialDocument==='readiness');
  const [receipt,setReceipt]=useState<MailAttempt|null>(null);
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState<Notice>(''),[preview,showPdf]=useState(false),[confirmed,confirm]=useState(false);
  const lock=useRef(false),retry=useRef<{key:string;id:string}|null>(null);
  const read=useCallback(async ():Promise<MailView>=> (await (await request({action:'view',orderId})).json()).data,[request,orderId]);
  const apply=useCallback((v:MailView)=>{
    setView(v);to(old=>v.recipients.find(r=>r.address===old)?.address??(v.recipients.length===1?v.recipients[0]!.address:''));
  },[]);
  useEffect(()=>{let active=true;read().then(v=>{if(active){apply(v);const d=v.documents.find(item=>item.id===initialDocument)??(v.documents.length===1?v.documents[0]:null);if(d){selectDoc(d.id);lang(d.locale);}}})
    .catch(()=>{if(active)setNotice('error');});return ()=>{active=false;};},[read,apply,initialDocument]);
  useEffect(()=>{
    if(!pickup||busy)return;
    let active=true,reading=false;
    const sync=async()=>{if(document.hidden||lock.current||reading)return;reading=true;
      try{const v=await read();if(active&&!lock.current)apply(v);}catch{/* The refresh button remains available. */}finally{reading=false;}};
    const timer=window.setInterval(sync,10000);
    window.addEventListener('focus',sync);
    return ()=>{active=false;window.clearInterval(timer);window.removeEventListener('focus',sync);};
  },[pickup,busy,read,apply]);
  const doc=view?.documents.find(d=>d.id===docId),recipient=view?.recipients.find(r=>r.address===address);
  const letter=doc&&recipient&&view?documentLetter(language,recipient,view.orderNumber,doc):null;
  const prior=view?.history.find(it=>it.documentId===docId&&it.recipient.toLowerCase()===address.toLowerCase());
  const uncertain=prior?.status==='unknown'||prior?.status==='submitting';
  const repeat=prior?.status==='accepted'||prior?.status==='checkedAccepted';
  async function dispatch(payload?:Record<string,unknown>){
    if(lock.current)return;lock.current=true;setBusy(true);setNotice('');setReceipt(null);
    try{
      const result=payload?await (await request(payload)).json():null;
      const next=await read();
      apply(next);setReceipt(result?next.history.find(item=>item.id===result.data.id)??null:null);confirm(false);retry.current=null;
    }catch(e){
      const code=e instanceof Error?e.message:'';
      setNotice((code==='CONFLICT'||code==='NOT_READY')?'conflict':code==='NOT_AVAILABLE'?'unavailable':code==='MAIL_UNCONFIGURED'?'notConfigured':code==='MAIL_REVIEW_REQUIRED'?'reviewHint':'error');
      try{apply(await read());}catch{/* The employee can refresh after reconnecting. */}
      confirm(false);
    }finally{lock.current=false;setBusy(false);}
  }
  function send(){
    if(!doc||!recipient||!view?.sender||!letter||uncertain||(repeat&&!confirmed))return;
    const body={action:'send',orderId,documentId:doc.id,recipient:recipient.address,name:recipient.name,sender:view.sender,locale:language,previous:prior?.id??null};
    const key=JSON.stringify(body);
    if(retry.current?.key!==key)retry.current={key,id:crypto.randomUUID()};
    void dispatch({...body,commandId:retry.current.id});
  }
  return <div className="mail-stack" data-testid="mail-compose">
    {!view&&!notice&&<p role="status">{m.loading}</p>}
    {view&&<>
      <p><strong>{m[view.channel]}</strong>{view.sender&&<> · {m.from} · {view.sender}</>}</p>
      {!view.sender&&<p className="inline-notice">{m.notConfigured} {hasPermission('workspace:finance')&&<Link href="/communication">{m.configure}</Link>}</p>}
      {view.readiness&&<div className="mail-actions" role="group" aria-label={m.nav}>{[false,true].map(isPickup=><Button key={String(isPickup)}
        variant={pickup===isPickup?'primary':'secondary'} aria-pressed={pickup===isPickup} disabled={busy}
        onClick={()=>{openPickup(isPickup);setReceipt(null);setNotice('');}}>{isPickup?m.pickup:m.pdfMode}</Button>)}</div>}
      {(pickup||view.documents.length>0)&&!view.recipients.length&&<p className="inline-notice">{m.noAddress} <Link href={customerHref}>{m.customer}</Link></p>}
      {pickup&&view.readiness?<PickupCompose key={view.readiness.version} view={view} notice={view.readiness} orderId={orderId} busy={busy} dispatch={dispatch}/>:
      !view.documents.length?<p>{m.noDocs}</p>:<>
        <fieldset className="mail-grid" disabled={busy}><FormField label={m.document}>{id=><Select id={id} value={docId} onChange={e=>{const d=view.documents.find(item=>item.id===e.target.value);selectDoc(e.target.value);if(d)lang(d.locale);showPdf(false);confirm(false);setNotice('');setReceipt(null);}}>
          <option value="">{m.choose}</option>{view.documents.map(d=><option key={d.id} value={d.id}>{m[d.kind]} · {d.number} · {d.locale.toUpperCase()}</option>)}</Select>}</FormField>
        <FormField label={m.recipient}>{id=><Select id={id} value={address} onChange={e=>{to(e.target.value);confirm(false);setReceipt(null);}}><option value="">{m.selectAddress}</option>
          {view.recipients.map(r=><option key={r.address} value={r.address}>{r.name} · {r.address}</option>)}</Select>}</FormField>
        <FormField label={m.language}>{id=><Select id={id} value={language} onChange={e=>{lang(e.target.value as Locale);confirm(false);setReceipt(null);}}><option value="de">Deutsch</option><option value="ru">Русский</option></Select>}</FormField></fieldset>
        {letter&&doc&&<LetterPreview letter={letter} language={language} file={doc.number+'.pdf'}/>}
        {doc&&<div className="mail-attachment"><span>{m.attachment} · <strong>{doc.number}.pdf</strong> · {doc.locale.toUpperCase()}</span>
          <Button variant="secondary" aria-expanded={preview} disabled={busy} onClick={()=>showPdf(!preview)}>{preview?m.hidePdf:m.pdf}</Button></div>}
        {doc&&preview&&<AttachmentPreview orderId={orderId} doc={doc} close={()=>showPdf(false)}/>}
        {letter&&<div className="mail-stack">
          {repeat&&<Checkbox label={m.repeat} checked={confirmed} disabled={busy} onChange={e=>confirm(e.target.checked)}/>}
          {uncertain&&<p role="status">{prior?.status==='unknown'?m.reviewHint:m.submitting}</p>}
          <div><Button disabled={busy||!view.sender||uncertain||(repeat&&!confirmed)} onClick={send}>{busy?m.working:repeat?m.resend:m.send}</Button></div></div>}
      </>}
      {view.sender&&hasPermission('workspace:finance')&&<MailboxCheck key={view.sender} view={view} orderId={orderId} busy={busy} dispatch={dispatch}/>}
      {receipt&&<p role="status" className="inline-notice">{m[receipt.status]} · {receipt.kind==='check'?m.check:receipt.kind==='readiness'?m.pickup:receipt.number+'.pdf'} · {receipt.recipient}</p>}
      <History focusHistory={focusHistory} items={view.history} busy={busy} onReview={(id,accepted)=>void dispatch({action:'reconcile',orderId,id,accepted})}/>
    </>}
    {notice&&<p role="alert">{m[notice]}</p>}
    <div><Button disabled={busy} variant="ghost" onClick={()=>void dispatch()}>{m.refresh}</Button></div>
  </div>;
}
export function OrderMailPanel(props:{orderId:string;customerHref:string;initialDocument:string;initiallyOpen:boolean;focusHistory?:boolean}){
  const {locale}=useLocalization(),m=mailText[locale],[open,toggle]=useState(props.initiallyOpen);
  const {session,transportSuspended,hasPermission}=useStaffAccess();
  if(!session||transportSuspended||!hasPermission('workspace:communication'))return null;
  return <section className="panel mail-panel" id="order-mail" data-testid="order-mail"><div className="section-heading">
    <h2>{m.title}</h2><Button aria-expanded={open} variant="secondary" onClick={()=>toggle(!open)}>{open?m.close:m.open}</Button></div>
    {open&&<Compose key={session.contextId} {...props}/>}</section>;
}
