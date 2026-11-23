"use client";
import { useEffect,useRef,useState } from 'react';
import { Button } from '@/components/ui/controls';
import { useLocalization } from '@/localization/localization-provider';
import { formatDate } from '@/localization/formatting';
import { useStaffAccess } from '@/staff-access/access-provider';
import { usePhotoRequest } from './photo-client';
import { sheetDate } from '@/shifts/timesheet-contract';
import { retentionReview } from './retention-review';
import { PrivateImage } from './private-image';
import type { PhotoRequestRecord,PrivacyDecision } from './privacy-contract';

const actionText={approve:'privacyApproved',retain:'privacyRetained',defer:'privacyDeferred'} as const;
const stageText={before:'ppBefore',after:'ppAfter',defect:'ppDefect'} as const;
const angleText={overall:'ppOverall',side:'ppSide',sole:'ppSole',detail:'ppDetail'} as const;
type Submit=(input:Record<string,unknown>)=>Promise<boolean>;

function Case({row,review,busy,submit}:{row:PhotoRequestRecord;review:boolean;busy:boolean;submit:Submit}) {
  const {messages:m,locale}=useLocalization();
  const [reason,setReason]=useState(''),[opened,setOpened]=useState<string|null>(null);
  const request=usePhotoRequest();
  const last=row.decisions.at(-1),pending=!last||last.action==='defer';
  const status=last?.action==='defer'&&!row.claims.length?m.privacyRecheck:last?m[actionText[last.action]]:m.privacyPending;
  async function decide(decision:PrivacyDecision){
    if(await submit({action:'decide',visitId:row.visitId,requestId:row.id,version:last?.version??0,decision,reason}))setReason('');
  }
  const date=(at:number)=>formatDate(at,locale,{dateStyle:'short',timeStyle:'short'});
  return <article className="privacy-case">
    <strong>{row.assetNumber} · {row.orderNumber}</strong><p><b>{status}</b> · {row.actor} · {date(row.createdAt)}</p>
    {row.claims.length>0&&<p>{m.privacyClaims} · {row.claims.join(', ')}</p>}
    <details><summary>{m.ppPhotos} ({row.photos.length})</summary><ul>{row.photos.map(p=><li key={p.id}>{m[stageText[p.stage]]} · {m[angleText[p.angle]]}{p.caption&&' · '+p.caption} <Button variant="ghost" aria-expanded={opened===p.id} onClick={()=>setOpened(opened===p.id?null:p.id)}>{opened===p.id?m.close:m.ppEnlarge}</Button>
      {opened===p.id&&<PrivateImage key={p.id} photo={p} request={request} visit={row.visitId} full/>}</li>)}</ul></details>
    {row.decisions.length>0&&<ol>{row.decisions.map(d=><li key={d.version}>{m[actionText[d.action]]} · {d.actor} · {date(d.at)}<br/>{d.reason}</li>)}</ol>}
    {review&&pending&&<fieldset disabled={busy} className="privacy-decision"><legend>{m.privacyDecision}</legend>
      <label>{m.privacyReason}<input value={reason} maxLength={500} onChange={e=>setReason(e.target.value)} /></label>
      <div className="pp-actions">
        {row.claims.length>0?last?.action!=='defer'&&<Button disabled={!reason.trim()} onClick={()=>void decide('defer')}>{m.privacyDefer}</Button>:
        <Button disabled={!reason.trim()} onClick={()=>void decide('approve')}>{m.privacyApprove}</Button>}
        <Button variant="secondary" disabled={!reason.trim()} onClick={()=>void decide('retain')}>{m.privacyRetain}</Button>
      </div></fieldset>}
  </article>;
}
export function PhotoRequests({visit,hasPhotos=true,reviewDate}:{visit?:string;hasPhotos?:boolean;reviewDate?:string|null}) {
  const {session}=useStaffAccess(),{messages:m,locale}=useLocalization(),request=usePhotoRequest();
  const [expanded,setExpanded]=useState(!visit),[rows,setRows]=useState<PhotoRequestRecord[]|null>(null);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[offset,setOffset]=useState(0),[revision,refresh]=useState(0);
  const mutation=useRef<AbortController|null>(null);
  useEffect(()=>()=>mutation.current?.abort(),[]);
  useEffect(()=>{
    if(!expanded)return;
    const c=new AbortController();
    async function read(){
      try{const response=await request('privacy',visit?{action:'list',visitId:visit}:{action:'queue',offset},c.signal);
        const body=await response.json();if(!c.signal.aborted){setRows(body.data);setError('');}}
      catch{if(!c.signal.aborted){setError(m.ppFailure);setRows(null);}}
    }
    void read();
    const timer=window.setInterval(()=>refresh(n=>n+1),30000);
    return ()=>{c.abort();clearInterval(timer);};
  },[expanded,request,visit,offset,revision,m.ppFailure]);
  async function submit(input:Record<string,unknown>){
    if(mutation.current)return false;
    const c=new AbortController();mutation.current=c;setBusy(true);setError('');
    try{await request('privacy',{...input,commandId:crypto.randomUUID()},c.signal);
      if(!c.signal.aborted){setRows(null);if(!visit)setOffset(0);refresh(n=>n+1);}return true;}
    catch{if(!c.signal.aborted)setError(m.ppChanged);return false;}
    finally{if(!c.signal.aborted)setBusy(false);mutation.current=null;}
  }
  const pending=rows?.some(r=>!r.decisions.length||r.decisions.at(-1)?.action==='defer');
  return <section className="panel privacy-panel" data-testid={visit?'visit-privacy':'privacy-queue'}>
    {visit?<Button variant="ghost" aria-expanded={expanded} onClick={()=>setExpanded(v=>!v)}>{m.privacyTitle}</Button>:<h2>{m.privacyQueue}</h2>}
    {expanded&&<><p>{m.privacyHelp}</p>
      {visit&&<p data-testid="photo-review-date">{reviewDate?<>{m.retentionDate} <time dateTime={reviewDate}>{sheetDate(reviewDate,locale)}</time></>:m.retentionAwait}</p>}
      {!visit&&<details className="privacy-guidance"><summary>{m.retentionHeading}</summary>
        <p>{m.retentionIntro}</p><dl>
        <dt>{m.retentionPhotos}</dt><dd>{m.retentionPhotoRule.replace('{n}',String(retentionReview.photoDays))}</dd>
        <dt>{m.retentionOrders}</dt><dd>{m.retentionOrderRule.replace('{n}',String(retentionReview.orderMonths))}</dd>
        <dt>{m.retentionMail}</dt><dd>{m.retentionMailRule.replace('{n}',String(retentionReview.correspondenceDays))}</dd>
        <dt>{m.retentionBackups}</dt><dd>{m.retentionBackupRule.replace('{n}',String(retentionReview.backupDays))}</dd>
        </dl><p>{m.retentionRequest}</p></details>}
      {error&&<p role="alert">{error}</p>}
      {!rows&&!error&&<p role="status">{m.stateLoading}</p>}
      {rows?.length===0&&<p>{m.privacyEmpty}</p>}
      {rows?.slice(0,visit?undefined:25).map(row=><Case key={row.id} row={row} busy={busy} review={!!session?.permissions.includes('privacy:review')} submit={submit}/>)}
      <div className="pp-actions">
        {visit&&hasPhotos&&rows&&!pending&&<Button disabled={busy} onClick={()=>void submit({action:'open',visitId:visit})}>{m.privacyOpen}</Button>}
        <Button variant="ghost" disabled={busy} onClick={()=>refresh(n=>n+1)}>{m.accessReload}</Button>
        {!visit&&offset>0&&<Button onClick={()=>{setRows(null);setOffset(n=>n-25);}}>{m.customerPreviousPage}</Button>}
        {!visit&&rows&&rows.length>25&&<Button onClick={()=>{setRows(null);setOffset(n=>n+25);}}>{m.customerNextPage}</Button>}
      </div></>}
  </section>;
}
