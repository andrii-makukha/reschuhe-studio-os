"use client";
import { useEffect, useRef, useState } from 'react';
import { Button, Checkbox, Dialog, FormField, Select, TextInput } from '@/components/ui/controls';
import { useLocalization } from '@/localization/localization-provider';
import type { Dictionary } from '@/localization/dictionaries/german';
import type { Locale } from '@/localization/messages';
import { formatDate } from '@/localization/formatting';
import { berlinDate, berlinDayBounds } from './berlin-calendar';
import { correctionTotals, berlinChoices, berlinWallTime, type CorrectableShift, type CorrectionPreview, type CorrectionTotals, type ShiftCorrection } from './corrections-contract';
import type { useCorrections } from './correction-client';

export type Client=ReturnType<typeof useCorrections>;
export interface EditShift { shift:CorrectableShift; date:string; name:string; employee?:string }
export const timestamp=(at:number,locale:Locale)=>formatDate(at,locale,{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23',timeZoneName:'shortOffset'});
function hours(ms:number){const sec=Math.floor(Math.abs(ms)/1000);return [Math.floor(sec/3600),Math.floor(sec/60)%60,sec%60].map(n=>String(n).padStart(2,'0')).join(':');}
export function correctionNotice(code:string,m:Dictionary) {
  const messages:Record<string,string>={SENT:m.cxSent,DECIDED:m.cxRecorded,UNKNOWN:m.cxMissingAck,SELF_REVIEW:m.cxSelfNote,INVALID_INPUT:m.qInvalid,
    SHIFT_OVERLAP:m.cxOverlap,SERVICE_OVERLAP:m.amBlocked,INVALID_INTERVAL:m.amInvalid,ACTIVE_SERVICE:m.cxActive,INVALID_END:m.cxInvalid,CORRECTION_PENDING:m.cxExisting,
    CONFLICT:m.cxOther,NOT_AVAILABLE:m.cxOther,CLOCK_CONFLICT:m.shClockError};
  return messages[code]??m.cxMissingAck;
}
export function Impact({before,after,at,day=false}:{before:CorrectionTotals;after:CorrectionTotals;at:number;day?:boolean}) {
  const {messages:m,locale}=useLocalization(), delta=after.workMs-before.workMs;
  return <div className="shift-impact"><table><caption>{day?m.cxDay:m.cxShift} · {m.cxAsOf} {timestamp(at,locale)}</caption>
    <thead><tr><td/><th scope="col">{m.cxBefore}</th><th scope="col">{m.cxAfter}</th></tr></thead>
    <tbody><tr><th scope="row">{m.shWork}</th><td>{hours(before.workMs)}</td><td>{hours(after.workMs)}</td></tr>
      <tr><th scope="row">{m.shPauseTime}</th><td>{hours(before.breakMs)}</td><td>{hours(after.breakMs)}</td></tr></tbody></table>
    <p>{m.cxChange} <strong>{delta>0?'+':delta<0?'−':''}{hours(delta)}</strong></p>{after.breakMs!==before.breakMs&&<p>{m.cxBreakDelta} <strong>{after.breakMs>before.breakMs?'+':'−'}{hours(after.breakMs-before.breakMs)}</strong></p>}</div>;
}
export function CalendarImpact({marks,afterMarks=marks,oldEnd,newEnd,requested,initialDate}:{afterMarks?:ShiftCorrection['marks'];marks:ShiftCorrection['marks'];oldEnd:number|null;newEnd:number;requested:number;initialDate:string}) {
  const {messages:m}=useLocalization(),[date,setDate]=useState(initialDate);
  const old=oldEnd??requested;
  const first=berlinDate(Math.min(marks[0]!.at,afterMarks[0]!.at)),last=berlinDate(Math.max(old,newEnd));
  if(first===last)return null;
  const bounds=berlinDayBounds(date);
  return <div className="shift-calendar-impact" data-testid="correction-day-impact">
    <FormField label={m.cxDay}>{id=><TextInput id={id} type="date" value={date} min={first} max={last}
      onChange={e=>{if(e.target.value&&e.target.validity.valid)setDate(e.target.value);}}/>}</FormField>
    <Impact day before={correctionTotals(marks,old,bounds)} after={correctionTotals(afterMarks,newEnd,bounds)} at={requested}/>
  </div>;
}
export function WriteStatus({client,close}:{client:Client;close:()=>void}) {
  const {messages:m}=useLocalization();
  return <div role="status">{client.busy?m.qSaving:client.notice?correctionNotice(client.notice,m):null}
    {client.notice==='UNKNOWN'&&<Button variant="secondary" disabled={client.busy} onClick={async()=>{if(await client.retry())close();}}>{m.cxRetry}</Button>}</div>;
}
export function RequestCorrection({selection,client,close}:{selection:EditShift;client:Client;close:()=>void}) {
  const {messages:m,locale}=useLocalization();
  const {shift,date,name,employee}=selection;
  const [wall,setWall]=useState(shift.end===null?date+'T':berlinWallTime(shift.end)),[offset,setOffset]=useState('');
  const [reason,setReason]=useState(''),[preview,setPreview]=useState<CorrectionPreview|null>(null),[error,setError]=useState(''),[checking,setChecking]=useState(false);
  const controller=useRef<AbortController|null>(null);
  useEffect(()=>()=>{controller.current?.abort();},[]);
  const reset=()=>{controller.current?.abort();setPreview(null);setError('');setChecking(false);client.clear();};
  const choices=berlinChoices(wall),chosen=choices.length===1?choices[0]:choices.find(v=>v.offset===offset);
  const target={first:shift.first,last:shift.last,revision:shift.revision,date,at:chosen?.at,...(employee?{employee}:{})};
  const locked=client.busy||client.notice==='UNKNOWN';
  async function check(){
    if(!chosen)return;
    const c=new AbortController();controller.current=c;setChecking(true);setError('');
    try{const v=await client.post<CorrectionPreview>({action:'preview',target},c.signal);if(!c.signal.aborted)setPreview(v);}
    catch(e){if(!c.signal.aborted)setError(correctionNotice(e instanceof Error?e.message:'UNKNOWN',m));}
    finally{if(!c.signal.aborted)setChecking(false);}
  }
  return <Dialog open title={m.cxRequest} closeLabel={m.close} onClose={close}>
    <p><strong>{name}</strong> · {m.cxSelect} {timestamp(shift.start,locale)}</p>
    <p>{m.cxBefore} · {shift.end===null?m.cxMissing:timestamp(shift.end,locale)}</p>
    <form className="shift-correction-form" onSubmit={async e=>{e.preventDefault();if(!preview){await check();return;}
      if(await client.write({action:'submit',target,reason:reason.trim(),commandId:crypto.randomUUID()}))close();}}>
      <FormField label={m.cxEnd}>{id=><TextInput id={id} type="datetime-local" required value={wall.endsWith('T')?'':wall}
        disabled={locked} onChange={e=>{reset();setOffset('');setWall(e.target.value);}}/>}</FormField>
      {wall.length===16&&!choices.length&&<p role="alert">{m.cxGap}</p>}
      {choices.length>1&&<FormField label={m.cxOffset}>{id=><Select id={id} value={offset} disabled={locked} onChange={e=>{reset();setOffset(e.target.value);}}>
        <option value="">{m.cxChooseOffset}</option>{choices.map(v=><option key={v.at} value={v.offset}>{v.offset}</option>)}</Select>}</FormField>}
      <FormField label={m.cxReason}>{id=><textarea id={id} className="input" required value={reason} maxLength={600} disabled={locked}
        onChange={e=>setReason(e.target.value)}/>}</FormField>
      {preview&&<><Impact before={preview.before} after={preview.after} at={preview.at}/><CalendarImpact marks={preview.marks} oldEnd={preview.oldEnd} newEnd={chosen!.at} requested={preview.at} initialDate={date}/></>}
      {error&&<p role="alert">{error}</p>}<WriteStatus client={client} close={close}/>
      <Button type="submit" disabled={locked||checking||!chosen||!reason.trim()}>{preview?m.cxSubmit:m.cxCheck}</Button>
    </form></Dialog>;
}
export function ReviewCorrection({row,canReview,client,close}:{row:ShiftCorrection;canReview:boolean;client:Client;close:()=>void}){
  const {messages:m,locale}=useLocalization(),[note,setNote]=useState(''),[self,setSelf]=useState(false);
  const pending=row.status==='pending',review=canReview&&pending,locked=client.busy||client.notice==='UNKNOWN';
  const decision=async(action:'approve'|'reject')=>{if(await client.write({action,id:row.id,note:note.trim(),confirmSelf:self,commandId:crypto.randomUUID()}))close();};
  const labels={start:m.shStart,break:m.shBreak,resume:m.shResume,end:m.shEnd};
  return <Dialog open title={pending?m.cxReview:m.cxDetails} closeLabel={m.close} onClose={close}>
    <p><strong>{row.employee}</strong> · {row.reason}</p>
    <p>{m.cxRequester} · {row.requester} · {timestamp(row.requestedAt,locale)}</p>
    <details><summary>{m.cxOrigin}</summary><ul>{row.marks.map((v,i)=><li key={i}>{labels[v.action]} · {timestamp(v.at,locale)}</li>)}</ul></details>
    {row.amendment?<div><strong>{row.amendment.edit.kind==='arrival'?m.amArrival:row.amendment.edit.kind==='remove-break'?m.amRemove:row.amendment.edit.index===null?m.amNewBreak:m.amEditBreak}</strong>
      <p>{m.amNewMarks}</p><ul>{row.amendment.afterMarks.map((v,i)=><li key={i}>{labels[v.action]} · {timestamp(v.at,locale)}</li>)}</ul></div>:<><p>{m.cxBefore} · {row.oldEnd===null?m.cxMissing:timestamp(row.oldEnd,locale)}</p>
    <p><strong>{m.cxNewEnd}</strong> · {timestamp(row.proposedEnd,locale)}</p></>}
    <Impact before={row.before} after={row.after} at={row.requestedAt}/>
    <CalendarImpact marks={row.marks} afterMarks={row.amendment?.afterMarks} oldEnd={row.oldEnd} newEnd={row.proposedEnd} requested={row.requestedAt} initialDate={row.referenceDate}/>
    {!pending&&<p>{row.status==='approved'?m.cxApproved:m.cxRejected} · {m.cxDecided} · {row.reviewer} · {timestamp(row.decidedAt!,locale)}
      {row.selfReview?' · '+m.cxSelfLabel:''}{row.decisionNote?' · '+row.decisionNote:''}</p>}
    {review&&<div className="shift-correction-form">
      <FormField label={m.cxNote}>{id=><textarea id={id} className="input" disabled={locked} maxLength={600} value={note} onChange={e=>setNote(e.target.value)}/>}</FormField>
      {row.needsSelfConfirmation&&<Checkbox label={m.cxSelf} checked={self} disabled={locked} onChange={e=>setSelf(e.target.checked)}/>}
      <WriteStatus client={client} close={close}/>
      <div className="shift-actions"><Button disabled={locked||(row.needsSelfConfirmation&&(!self||!note.trim()))} onClick={()=>void decision('approve')}>{m.cxApprove}</Button>
        <Button variant="secondary" disabled={locked||!note.trim()||(row.needsSelfConfirmation&&!self)} onClick={()=>void decision('reject')}>{m.cxReject}</Button></div>
    </div>}</Dialog>;
}
