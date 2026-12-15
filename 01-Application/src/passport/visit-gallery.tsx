"use client";
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button,FormField,Select,TextInput } from '@/components/ui/controls';
import { useLocalization } from '@/localization/localization-provider';
import type { Dictionary } from '@/localization/dictionaries/german';
import { formatDate } from '@/localization/formatting';
import { useEnterMotion } from '@/motion/use-enter-motion';
import { PHOTO_ACCEPT,PHOTO_MAX_BYTES,PHOTO_PAGE_SIZE,photoAngles,photoStages,type PhotoAngle,type PhotoStage,type VisitGallery,type VisitPhoto } from './photo-contract';
import { usePhotoRequest,type PhotoRequest } from './photo-client';
import { PhotoRequests } from './photo-requests';
import { PhotoGallery, PhotoStrip, useCachedLoader, type PhotoLoader, type StripPhoto } from '@/photos/photo-strip';
import { useHeightTransition } from '@/motion/motion-timing';
import './passport.css';

const stageKey={before:'ppBefore',defect:'ppDefect',after:'ppAfter'} as const;
const angleKey={overall:'ppOverall',side:'ppSide',sole:'ppSole',detail:'ppDetail'} as const;
const err=(m:Dictionary,code:string)=>code==='CAPTURE_UNAVAILABLE'?m.ppCaptureUnavailable:code==='DEVICE_UNAVAILABLE'?m.ppDeviceUnavailable:code==='DEVICE_BUSY'?m.ppDeviceBusy:code==='DEVICE_TIMEOUT'?m.ppDeviceTimeout:code==='CAMERA_NOT_STARTED'?m.ppCameraNotStarted:
  code==='PHOTO_DECODER_UNAVAILABLE'?m.ppDecoderUnavailable:code==='INVALID_PHOTO'?m.ppBadPhoto:code==='PHOTO_UNAVAILABLE'?m.ppUnreadable:
  code==='CONFLICT'||code==='NOT_AVAILABLE'?m.ppChanged:code==='PRIVATE'?m.ppAccessLost:m.ppFailure;

function PhotoForm({visit,request,initialStage,replace,cancel,onSaved}:{visit:string;request:PhotoRequest;initialStage:PhotoStage;replace:VisitPhoto|null;cancel:()=>void;onSaved:(duplicate:boolean)=>void}) {
  const {locale,messages:m}=useLocalization(),[stage,setStage]=useState<PhotoStage>(initialStage),[angle,setAngle]=useState<PhotoAngle>(replace?.angle??'overall');
  const [caption,setCaption]=useState(replace?.caption??''),[reason,setReason]=useState(''),[file,setFile]=useState<File|null>(null);
  const [busy,setBusy]=useState<'file'|'device'|'capture'|null>(null),[error,setError]=useState(''),command=useRef(''),inFlight=useRef(false);
  const controller=useRef<AbortController|null>(null),form=useRef<HTMLFormElement>(null);useEnterMotion(form,'panel');
  useEffect(()=>()=>controller.current?.abort(),[]);
  useEffect(()=>{
    if(initialStage==='after'&&!replace)form.current?.querySelector<HTMLInputElement>('input[name="photoStage"]:checked')?.focus();
  },[initialStage,replace]);
  const change=()=>{command.current='';setError('');};
  async function save(source:'file'|'device'|'capture') {
    if(inFlight.current || (replace && !reason.trim()))return;
    if(source==='file' && !file)return;
    if(source==='file' && file && (!file.size||file.size>PHOTO_MAX_BYTES)){setError('INVALID_PHOTO');return;}
    inFlight.current=true;setBusy(source);setError('');
    const c=new AbortController();controller.current=c;
    command.current ||= crypto.randomUUID();
    try {
      const input={visitId:visit,commandId:command.current,stage,angle,caption,replaces:replace?.id??null,reason};
      const r=source!=='file'?await request(source,{...input,locale},c.signal):await request('upload',input,c.signal,file!);
      const {data}=await r.json();
      if(!c.signal.aborted&&data.visitId===visit&&typeof data.id==='string')onSaved(data.duplicate===true);
    } catch(e){if(!c.signal.aborted && !(e instanceof Error && e.message==='DEVICE_CANCELLED'))setError(e instanceof Error && e.message==='DEVICE_UNAVAILABLE' && source==='capture'?'CAPTURE_UNAVAILABLE':e instanceof Error?e.message:'UNKNOWN');}
    finally{inFlight.current=false;if(!c.signal.aborted)setBusy(null);}
  }
  return <form ref={form} className="pp-form" onSubmit={e=>{e.preventDefault();void save('file');}}><fieldset disabled={!!busy}><legend>{replace?m.ppReplace:m.ppAdd}</legend>
    <div className="pp-form-grid">
    <div className="pp-fields">
      <fieldset className="pp-stage-choice" disabled={!!replace}>
        <legend>{m.ppStage}</legend>
        <div className="pp-stage-options">
          {photoStages.map(option=><label key={option}>
            <input type="radio" name="photoStage" value={option} checked={stage===option}
              onChange={()=>{setStage(option);change();}}/>
            {m[stageKey[option]]}
          </label>)}
        </div>
      </fieldset>
      <FormField label={m.ppAngle}>{id=><Select id={id} disabled={!!replace} value={angle} onChange={e=>{setAngle(e.target.value as PhotoAngle);change();}}>{photoAngles.map(a=><option key={a} value={a}>{m[angleKey[a]]}</option>)}</Select>}</FormField></div>
    <FormField label={m.ppCaption}>{id=><TextInput id={id} value={caption} maxLength={300} onChange={e=>{setCaption(e.target.value);change();}}/>}</FormField>
    {replace&&<FormField label={m.ppReason}>{id=><TextInput id={id} required value={reason} maxLength={300} onChange={e=>{setReason(e.target.value);change();}}/>}</FormField>}
    <div className="pp-source-list">
      <div className="pp-source">
        <Button type="button" disabled={!!replace&&!reason.trim()} onClick={()=>void save('capture')}>{m.ppCapture}</Button>
        <p className="field-help">{busy==='capture'?<span role="status">{m.ppCaptureWaiting}</span>:m.ppCaptureHint}</p>
      </div>
      <div className="pp-source">
        <Button type="button" variant="secondary" disabled={!!replace&&!reason.trim()} onClick={()=>void save('device')}>{m.ppDeviceImport}</Button>
        <p className="field-help">{busy==='device'?<span role="status">{m.ppDeviceWaiting}</span>:m.ppDeviceHint}</p>
      </div>
    </div>
    <div className="pp-file-source">
      <FormField label={m.ppChoose} help={m.ppRules}>{(id,help)=><TextInput id={id} aria-describedby={help} type="file" required accept={PHOTO_ACCEPT} onChange={e=>{setFile(e.target.files?.[0]??null);change();}}/>}</FormField>
      <Button type="submit" variant="secondary" disabled={!file||!!replace&&!reason.trim()}>{busy==='file'?m.qSaving:m.ppSave}</Button>
    </div>
    {error&&<p className="field-error" role="alert">{err(m,error)}</p>}
    </div>
  </fieldset>{busy!=='file'&&<Button type="button" variant="ghost" onClick={cancel}>{m.cancel}</Button>}</form>;
}
/** F65.2: the pair in an order shows its photos at once; "add photo" only adds (owner 14.12.2026). */
export function OrderItemPhotos({visit,number}:{visit:string;number:string}) {
  return <VisitPhotos visit={visit} number={number} desk/>;
}

export function VisitPhotos({visit,number,desk,startAdding=false}:{visit:string;number:string;desk:boolean;startAdding?:boolean}) {
  const {locale,messages:m}=useLocalization(),request=usePhotoRequest();
  const [data,setData]=useState<{key:string;value:VisitGallery;n:number}|null>(null),[history,setHistory]=useState(false),[offset,setOffset]=useState(0);
  const [revision,refresh]=useState(0),[error,setError]=useState(''),[notice,setNotice]=useState(''),[angle,setAngle]=useState<PhotoAngle|'all'>('all');
  const [form,setForm]=useState<PhotoStage|VisitPhoto|null>(startAdding?'before':null),[chosen,setChosen]=useState<number|null>(null);
  const action=useRef<AbortController|null>(null),wrap=useRef<HTMLDivElement>(null);useEnterMotion(wrap,'panel');
  // F65.3: a new filter keeps the photos on screen until the new set arrives (the card neither empties nor jumps);
  // only a page of this same visit is kept, never one of another visit.
  const key=JSON.stringify([visit,offset,history,angle]),page=data&&(data.key===key||JSON.parse(data.key)[0]===visit)?data.value:null,stale=!!page&&data?.key!==key;
  const shownKey=data?.key??'',later=(data?.n??0)>1;
  useHeightTransition(wrap,shownKey);
  useEffect(()=>()=>action.current?.abort(),[]);
  useEffect(()=>{
    const c=new AbortController();
    void request('gallery',{visitId:visit,offset,history,angle},c.signal).then(r=>r.json()).then(v=>{
      if(!c.signal.aborted){setData(previous=>({key,value:v.data,n:(previous?.n??0)+1}));setError('');}
    }).catch(e=>{if(!c.signal.aborted){setData(null);setError(e instanceof Error?e.message:'UNKNOWN');}});
    return ()=>c.abort();
  },[visit,offset,history,angle,request,revision,key]);
  // F65.2: thumbnails load the small preview, the gallery the display size; the stages keep their order in the gallery.
  const all=page?(['before','after','defect'] as const).flatMap(stage=>page.photos.filter(p=>p.stage===stage)):[];
  const load=useCachedLoader(useCallback<PhotoLoader>((photo,variant,signal)=>request('photo',{visitId:visit,photoId:photo.id,variant:variant==='thumb'?'thumb':'display'},signal).then(r=>r.blob()),[request,visit]));
  const strip=(photo:VisitPhoto):StripPhoto=>({id:photo.id,width:photo.width,height:photo.height,alt:photo.caption||m[stageKey[photo.stage]]+' · '+m[angleKey[photo.angle]],
    title:[m[stageKey[photo.stage]],m[angleKey[photo.angle]],photo.caption,photo.author+' · '+formatDate(photo.at,locale,{dateStyle:'short',timeStyle:'short'}),photo.replaces?m.ppEarlier+' · '+photo.reason:''].filter(Boolean).join(' · ')});
  async function original(photo:VisitPhoto) {
    action.current?.abort();const c=new AbortController();action.current=c;
    try {
      const r=await request('photo',{visitId:visit,photoId:photo.id,variant:'original'},c.signal),blob=await r.blob();if(c.signal.aborted)return;
      const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=r.headers.get('content-disposition')?.match(/filename="([^"]+)"/)?.[1]??'ReSchuhe';
      document.body.append(a);a.click();a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch(e){if(!c.signal.aborted)setError(e instanceof Error?e.message:'UNKNOWN');}
  }
  return <div className="pp-gallery" ref={wrap} data-testid="visit-gallery" aria-label={number+' · '+m.ppPhotos} aria-busy={stale||undefined}>
    <div className="section-heading"><h3>{m.ppPhotos} <span className="pp-count">{page?.total??''}</span></h3>
      {!form&&<Button variant="secondary" onClick={()=>{setNotice('');setForm('before');}}>{m.ppAdd}</Button>}</div>
    {form&&<PhotoForm key={typeof form==='string'?form:form.id} visit={visit} request={request} initialStage={typeof form==='string'?form:form.stage} replace={typeof form==='string'?null:form} cancel={()=>setForm(null)} onSaved={dup=>{setForm(null);setOffset(0);setAngle('all');setHistory(false);setNotice(dup?'duplicate':'saved');refresh(i=>i+1);}}/>}
    {notice&&<p role="status">{notice==='duplicate'?m.ppDuplicate:m.ppSaved}</p>}{error&&<p role="alert" className="field-error">{err(m,error)} <Button variant="ghost" onClick={()=>refresh(n=>n+1)}>{m.retry}</Button></p>}
    <div className="pp-filters"><FormField label={m.ppAngle}>{id=><Select id={id} value={angle} onChange={e=>{setAngle(e.target.value as typeof angle);setOffset(0);}}><option value="all">{m.ppAll}</option>{photoAngles.map(a=><option key={a} value={a}>{m[angleKey[a]]}</option>)}</Select>}</FormField>
      <label className="checkbox"><input type="checkbox" checked={history} onChange={e=>{setHistory(e.target.checked);setOffset(0);}}/>{m.ppHistory}</label></div>
    {!page&&!error&&<p role="status">{m.ppLoading}</p>}
    {page&&<>{(page.services.length>0||page.quality||page.claims.length>0||page.workers.length>0)&&<dl className="pp-ledger">
      {page.services.length>0&&<div><dt>{m.queueServices}</dt><dd>{page.services.map(s=>locale==='de'?s.nameDe:s.nameRu).join(' · ')}</dd></div>}
      {page.workers.length>0&&<div><dt>{m.ppWorkers}</dt><dd>{page.workers.join(' · ')}</dd></div>}
      {page.quality&&<div><dt>{m.ppQuality}</dt><dd>{page.quality==='qc-pass'?m.ppPassed:page.quality==='qc-return'?m.ppReturned:m.ppSubmitted}</dd></div>}
      {page.claims.length>0&&<div><dt>{m.ppClaims}</dt><dd>{page.claims.join(' · ')}</dd></div>}
    </dl>}
    {!page.photos.length?<p className="muted">{m.ppEmpty}</p>:<div className="pp-phases">{(['before','after','defect'] as const).map(stage=>{
      const photos=page.photos.filter(p=>p.stage===stage);
      if(stage==='defect'&&!photos.length)return null;
      return <section key={stage} className="pp-phase" data-phase={stage}><h4>{m[stageKey[stage]]}</h4>
        {!photos.length&&stage==='after'&&!form
          ? <Button variant="secondary" onClick={()=>{setNotice('');setForm('after');}}>{m.ppAddAfter}</Button>
          : !photos.length?<p className="muted">{m.ppEmptyAngle}</p>:<PhotoStrip photos={photos.map(strip)} load={load} appear={later} onOpen={photo=>setChosen(all.findIndex(p=>p.id===photo.id))}/>}</section>;
    })}</div>}
    {(page.more||offset>0)&&<div className="pp-actions"><Button variant="secondary" disabled={!offset} onClick={()=>setOffset(i=>Math.max(0,i-PHOTO_PAGE_SIZE))}>{m.customerPreviousPage}</Button><span>{offset+1}–{offset+page.photos.length} / {page.total}</span><Button variant="secondary" disabled={!page.more} onClick={()=>setOffset(i=>i+PHOTO_PAGE_SIZE)}>{m.customerNextPage}</Button></div>}</>}
    {desk&&page&&<PhotoRequests key={visit} visit={visit} hasPhotos={page.total>0} reviewDate={page.photoReviewDate}/>}
    <PhotoGallery photos={all.map(strip)} index={chosen} load={load} onIndex={setChosen} onClose={()=>setChosen(null)} actions={item=>{const photo=all.find(p=>p.id===item.id)!;return <>
      {desk&&<Button variant="secondary" onClick={()=>void original(photo)}>{m.ppOriginal}</Button>}
      {!history&&<Button variant="secondary" onClick={()=>{setForm(photo);setChosen(null);}}>{m.ppReplace}</Button>}</>;}}/>
  </div>;
}
