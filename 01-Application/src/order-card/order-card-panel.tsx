'use client';
import {useCallback,useEffect,useRef,useState} from 'react';
import {Button,Checkbox,FormField,Select} from '@/components/ui/controls';
import {useLocalization} from '@/localization/localization-provider';
import {formatDate} from '@/localization/formatting';
import {getMessages,type Locale} from '@/localization/messages';
import {useStaffAccess} from '@/staff-access/access-provider';
import {useDocumentRequest} from '@/reception-documents/use-documents';
import {LocalPdfViewer} from '@/reception-documents/pdf-viewer';
import {documentDate,documentMoney} from '@/reception-documents/contract';
import {PhotoStrip,type PhotoLoader} from '@/photos/photo-strip';
import {usePhotoRequest} from '@/passport/photo-client';
import {photoAngleKey,photoStageKey,type CardEdition,type CardPhoto,type CardView} from './contract';
import {mailText} from '@/document-mail/text';
import {cardText} from './text';
import './order-card.css';

function PhotoChoices({photos,selected,onChange,disabled}:{photos:CardPhoto[];selected:string[];onChange:(id:string)=>void;disabled:boolean}){
  const {locale,messages}=useLocalization(),m=cardText[locale],request=usePhotoRequest();
  const [limit,setLimit]=useState(8);
  const visits=new Map(photos.map(photo=>[photo.id,photo.visitId]));
  const load:PhotoLoader=(photo,variant,signal)=>request('photo',{visitId:visits.get(photo.id)!,photoId:photo.id,variant:variant==='thumb'?'thumb':'display'},signal).then(r=>r.blob());
  if(!photos.length)return <p className="field-help">{m.empty}</p>;
  return <fieldset className="card-photo-field" disabled={disabled}><legend>{m.selection}</legend><div className="card-photo-grid">
    <PhotoStrip itemClassName="card-photo-tile" load={load} photos={photos.slice(0,limit).map(photo=>({id:photo.id,title:messages[photoStageKey[photo.stage]]+' · '+messages[photoAngleKey[photo.angle]]}))}
      extra={item=><Checkbox label={item.title} checked={selected.includes(item.id)} onChange={()=>onChange(item.id)}/>}/>
  </div>{limit<photos.length&&<Button variant="ghost" onClick={()=>setLimit(n=>n+8)}>{m.more}</Button>}</fieldset>;
}
function CardPdf({file,orderId,onClose}:{file:CardEdition;orderId:string;onClose:()=>void}){
  const {locale}=useLocalization();
  const read=useCallback((request:ReturnType<typeof useDocumentRequest>)=>request({orderId,id:file.id},true),[orderId,file.id]);
  return <LocalPdfViewer title={cardText[file.locale].title+' · '+file.number} number={file.number} endpoint="order-card" read={read}
    testId="order-card-pdf" unavailableText={cardText[locale].unavailable} onClose={onClose}/>;
}
function CardEditor({orderId,onMail}:{orderId:string;onMail:(id:string)=>void}){
  const {locale}=useLocalization(),m=cardText[locale],request=useDocumentRequest('order-card');
  const [language,setLanguage]=useState<Locale>('de'),[view,setView]=useState<CardView|null>(null);
  const [selected,setSelected]=useState<string[]>([]),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false);
  const [notice,setNotice]=useState<''|'created'|'conflict'|'unavailable'|'error'|'photoLimit'>(''),[preview,setPreview]=useState<CardEdition|null>(null);
  const [reload,setReload]=useState(0),retry=useRef<{payload:string;id:string}|null>(null),lock=useRef(false);
  const read=useCallback(async():Promise<CardView>=>(await (await request({action:'view',orderId,locale:language})).json()).data,[request,orderId,language]);
  useEffect(()=>{
    let active=true;
    read().then(result=>{
      if(active){setView(result);setSelected(previous=>previous.filter(id=>result.photos.some(photo=>photo.id===id)));}
    }).catch(()=>{if(active)setNotice('error');});
    return ()=>{active=false;};
  },[read,reload]);
  const renew=()=>{setView(null);setConfirmed(false);setSelected([]);setPreview(null);setReload(n=>n+1);};
  function toggle(id:string){setConfirmed(false);setNotice('');setSelected(old=>old.includes(id)?old.filter(value=>value!==id):[...old,id]);}
  async function issue(){
    if(!view||lock.current||(selected.length&&!confirmed))return;
    lock.current=true;setBusy(true);setNotice('');
    const body={action:'issue',orderId,locale:language,review:view.review,version:view.history[0]?.version??0,photos:selected,confirmed};
    const payload=JSON.stringify(body);
    if(retry.current?.payload!==payload)retry.current={payload,id:crypto.randomUUID()};
    try{
      const {id}=(await (await request({...body,commandId:retry.current.id})).json()).data as {id:string};
      const fresh=await read();setView(fresh);setSelected([]);setConfirmed(false);
      setPreview(fresh.history.find(entry=>entry.id===id)??null);setNotice('created');retry.current=null;
    }catch(e){
      const code=e instanceof Error?e.message:'';
      if(code==='CONFLICT'||code==='NOT_AVAILABLE'){renew();setNotice(code==='CONFLICT'?'conflict':'unavailable');}
      else setNotice(code==='CARD_PHOTO_LIMIT'?'photoLimit':'error');
    }finally{lock.current=false;setBusy(false);}
  }
  const lang=cardText[language],photoLabels=getMessages(language);
  return <div className="card-editor">
    <FormField label={m.language}>{id=><Select id={id} value={language} disabled={busy} onChange={event=>{
      // T-005: the language already shown loads nothing new; clearing the card here left "Loading…" for good.
      if(event.target.value===language)return;
      setView(null);setConfirmed(false);setPreview(null);setNotice('');setLanguage(event.target.value as Locale);
    }}><option value="de">Deutsch</option><option value="ru">Русский</option></Select>}</FormField>
    {!view&&!notice&&<p role="status">{m.loading}</p>}
    {view&&<>
      <article className="card-customer-preview" data-testid="order-card-content" lang={language}>
        <header><div><small>{lang.copy}</small><h3>{view.card.orderNumber}</h3></div><div>{view.card.customerName}<small>{view.card.customerNumber}</small></div></header>
        <p>{lang.accepted} · {formatDate(view.card.acceptedAt,language)}{view.card.contact&&' · '+lang.contact+' · '+view.card.contact}</p>
        {view.card.items.map(item=><section key={item.id} className="card-preview-item">
          <h4>{item.description}</h4><p>{[lang.position+' '+item.position,item.assetNumber,item.quantity,item.due&&lang.due+' · '+item.due].filter(Boolean).join(' · ')}</p>
          <strong>{lang.condition}</strong>{(item.condition||!item.defects.length)&&<p>{item.condition??lang.unknown}</p>}
          {item.defects.length>0&&<ul>{item.defects.map((defect,index)=><li key={index}>{defect}</li>)}</ul>}
          <strong>{lang.services}</strong><ul>{item.services.map((service,index)=><li key={index}>{service.quantity} × {service.name} · {documentMoney(service.grossCents,language)}{service.inclusion&&<small>{service.inclusion}</small>}</li>)}</ul>
          {view.photos.filter(p=>p.itemId===item.id&&selected.includes(p.id)).map(p=><span key={p.id} className="card-photo-summary">{photoLabels[photoStageKey[p.stage]]} · {photoLabels[photoAngleKey[p.angle]]}</span>)}
        </section>)}
        <footer><strong>{lang.gross}</strong><strong>{documentMoney(view.card.grossCents,language)}</strong></footer>
      </article>
      {view.photoRestricted?<p className="inline-notice">{m.blocked}</p>:view.card.items.map(item=><section className="card-photo-selection" key={item.id} aria-label={item.description}>
        {view.card.items.length>1&&<h4>{item.assetNumber??m.position+' '+item.position} · {item.description}</h4>}
        <PhotoChoices photos={view.photos.filter(p=>p.itemId===item.id)} selected={selected} onChange={toggle} disabled={busy}/>
      </section>)}
      <p role="status">{selected.length?m.selected+' · '+selected.length:m.noPhotos}</p>
      {selected.length>0&&<Checkbox label={m.confirm} disabled={busy} checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>}
      <div><Button disabled={busy||(selected.length>0&&!confirmed)} onClick={()=>void issue()}>{busy?m.preparing:m.issue}</Button></div>
      {view.history.length>0&&<section className="card-editions"><h3>{m.history}</h3>{view.history.map(file=><div key={file.id}>
        <span><strong>{file.number}</strong> · {file.locale==='de'?'Deutsch':'Русский'} · {documentDate(file.issuedAt,locale)} · {m.selected} {file.photoCount}</span>
        <Button variant="secondary" disabled={busy} onClick={()=>setPreview(file)}>{m.open}</Button>
        <a href="#order-mail" onClick={()=>onMail(file.id)}>{mailText[locale].newMail}</a>
      </div>)}</section>}
    </>}
    {notice&&<p role={notice==='created'?'status':'alert'}>{m[notice]} {notice==='error'&&<Button variant="ghost" onClick={()=>{setNotice('');renew();}}>{m.retry}</Button>}</p>}
    {preview&&<CardPdf key={preview.id} file={preview} orderId={orderId} onClose={()=>setPreview(null)}/>}
  </div>;
}
function OrderCardSection({orderId,ready,onMail}:{orderId:string;ready:boolean;onMail:(id:string)=>void}){
  const {locale}=useLocalization(),m=cardText[locale];const [open,setOpen]=useState(false);
  return <section id="customer-order-card" className="panel order-card-panel" aria-labelledby="customer-order-card-title" data-testid="order-card">
    <div className="section-heading"><div><h2 id="customer-order-card-title">{m.title}</h2><p className="field-help">{m.intro}</p></div>
      {ready?<Button variant="secondary" aria-expanded={open} aria-controls="customer-order-card-editor" onClick={()=>setOpen(value=>!value)}>{open?m.close:m.prepare}</Button>:<a href="#order-services">{m.agreement}</a>}</div>
    {!ready&&<p>{m.awaiting}</p>}
    <div id="customer-order-card-editor">{open&&ready&&<CardEditor onMail={onMail} orderId={orderId}/>}</div>
  </section>;
}
export function OrderCardPanel({orderId,ready,onMail}:{orderId:string;ready:boolean;onMail:(id:string)=>void}){
  const {session,hasPermission,transportSuspended}=useStaffAccess();
  return session&&!transportSuspended&&hasPermission('documents:issue')?<OrderCardSection key={session.contextId+orderId} orderId={orderId} ready={ready} onMail={onMail}/>:null;
}
