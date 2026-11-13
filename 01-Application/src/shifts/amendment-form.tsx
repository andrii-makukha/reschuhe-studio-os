"use client";
import { useEffect, useRef, useState } from 'react';
import { Button, Checkbox, Dialog, FormField, Select, TextInput } from '@/components/ui/controls';
import { useLocalization } from '@/localization/localization-provider';
import { berlinChoices, berlinWallTime, type CorrectionPreview } from './corrections-contract';
import type { AttendanceMark, ShiftEdit } from './amendment-contract';
import { CalendarImpact, Impact, WriteStatus, correctionNotice, timestamp, type EditShift, type Client } from './correction-forms';

type FieldTime={wall:string;offset:string};
const emptyTime=():FieldTime=>({wall:'',offset:''});
function fieldTime(at:number|null):FieldTime {
  if(at===null)return emptyTime();
  const wall=berlinWallTime(at),offset=berlinChoices(wall).find(choice=>Math.abs(choice.at-at)<60000)?.offset??'';
  return {wall,offset};
}
function instant(value:FieldTime,original?:number|null):number|null {
  const choices=berlinChoices(value.wall);
  const time=choices.length===1?choices[0]?.at:choices.find(c=>c.offset===value.offset)?.at;
  if(time===undefined)return null;
  // An unchanged boundary keeps the exact seconds of the original clock action.
  if(original!=null&&Math.floor(original/60000)===time/60000)return original;
  return time;
}
function TimeInput({label,value,change,disabled}:{label:string;value:FieldTime;change:(v:FieldTime)=>void;disabled:boolean}) {
  const {messages:m}=useLocalization(),choices=berlinChoices(value.wall);
  return <><FormField label={label}>{id=><TextInput id={id} type="datetime-local" required value={value.wall} disabled={disabled}
    onChange={e=>change({wall:e.target.value,offset:''})}/>}</FormField>
    {value.wall.length===16&&!choices.length&&<p role="alert">{m.cxGap}</p>}
    {choices.length===2&&<FormField label={label+' · '+m.amTimeOccurrence}>{id=><Select id={id} value={value.offset} disabled={disabled}
      onChange={e=>change({...value,offset:e.target.value})}><option value="">{m.cxChooseOffset}</option>
      {choices.map(c=><option key={c.offset} value={c.offset}>{c.offset}</option>)}</Select>}</FormField>}</>;
}
type Mode='arrival'|'add'|'edit'|'remove';
export function RequestAmendment({selection,client,close}:{selection:EditShift;client:Client;close:()=>void}) {
  const {messages:m,locale}=useLocalization(),{shift,date,name,employee}=selection;
  const [mode,setMode]=useState<Mode>('arrival'),[index,setIndex]=useState(0);
  const [from,setFrom]=useState(()=>fieldTime(shift.start)),[to,setTo]=useState(emptyTime);
  const [ongoing,setOngoing]=useState(false),[reason,setReason]=useState(''),[error,setError]=useState('');
  const [preview,setPreview]=useState<(CorrectionPreview & {afterMarks:AttendanceMark[]})|null>(null),[checking,setChecking]=useState(false);
  const controller=useRef<AbortController|null>(null);
  useEffect(()=>()=>controller.current?.abort(),[]);
  const locked=client.busy||client.notice==='UNKNOWN', old=shift.breaks[index];
  function reset(){ controller.current?.abort();setPreview(null);setError('');setChecking(false);client.clear(); }
  function select(next:Mode,position=0){
    reset();setMode(next);setIndex(position);
    const previous=shift.breaks[position];
    setFrom(next==='arrival'?fieldTime(shift.start):next==='edit'&&previous?fieldTime(previous.from):emptyTime());
    setTo(next==='edit'&&previous?fieldTime(previous.to):emptyTime());setOngoing(next==='edit'&&previous?.to===null);
  }
  const start=instant(from,mode==='edit'?old?.from:undefined),stop=ongoing?null:instant(to,mode==='edit'?old?.to:undefined);
  let edit:ShiftEdit|null=null;
  if(mode==='arrival'&&start!==null)edit={kind:'arrival',at:start};
  if(mode==='remove'&&old)edit={kind:'remove-break',index};
  if((mode==='add'||mode==='edit')&&start!==null&&(stop!==null||ongoing))edit={kind:'break',index:mode==='add'?null:index,from:start,to:stop};
  const target={first:shift.first,last:shift.last,revision:shift.revision,date,edit,...(employee?{employee}:{})};
  async function submit(){
    if(!edit)return;
    if(preview){
      if(await client.write({action:'submit',target,reason:reason.trim(),commandId:crypto.randomUUID()}))close();
      return;
    }
    const ctrl=new AbortController();controller.current=ctrl;setChecking(true);setError('');
    try{const result=await client.post<CorrectionPreview & {afterMarks:AttendanceMark[]}>({action:'preview',target},ctrl.signal);
      if(!ctrl.signal.aborted)setPreview(result);}
    catch(e){if(!ctrl.signal.aborted)setError(correctionNotice(e instanceof Error?e.message:'UNKNOWN',m));}
    finally{if(!ctrl.signal.aborted)setChecking(false);}
  }
  return <Dialog open title={m.amCorrect} closeLabel={m.close} onClose={close}><p><strong>{name}</strong> · {m.cxSelect} {timestamp(shift.start,locale)}</p>
    <form className="shift-correction-form" onSubmit={e=>{e.preventDefault();void submit();}}>
      <FormField label={m.amType}>{id=><Select id={id} value={mode} disabled={locked} onChange={e=>select(e.target.value as Mode)}>
        <option value="arrival">{m.amArrival}</option><option value="add">{m.amNewBreak}</option>
        {shift.breaks.length>0&&<><option value="edit">{m.amEditBreak}</option><option value="remove">{m.amRemove}</option></>}</Select>}</FormField>
      {(mode==='edit'||mode==='remove')&&<FormField label={m.amWhich}>{id=><Select id={id} value={index} disabled={locked} onChange={e=>select(mode,Number(e.target.value))}>
        {shift.breaks.map((b,i)=><option key={i} value={i}>{timestamp(b.from,locale)} – {b.to===null?m.shOngoing:timestamp(b.to,locale)}</option>)}</Select>}</FormField>}
      {mode!=='remove'&&<TimeInput label={mode==='arrival'?m.amArrived:m.amFrom} value={from} disabled={locked} change={v=>{reset();setFrom(v);}}/>}
      {(mode==='add'||mode==='edit')&&<>
        {shift.end===null&&<Checkbox label={m.amOpen} checked={ongoing} disabled={locked} onChange={e=>{reset();setOngoing(e.target.checked);}}/>}
        {!ongoing&&<TimeInput label={m.amTo} value={to} disabled={locked} change={v=>{reset();setTo(v);}}/>}</>}
      {mode==='remove'&&<p>{m.amRemoveHint}</p>}
      <FormField label={m.cxReason}>{id=><textarea className="input" id={id} required maxLength={600} value={reason} disabled={locked} onChange={e=>setReason(e.target.value)}/>}</FormField>
      {preview&&<><Impact before={preview.before} after={preview.after} at={preview.at}/><CalendarImpact marks={preview.marks} afterMarks={preview.afterMarks}
        oldEnd={preview.oldEnd} newEnd={preview.oldEnd??preview.at} requested={preview.at} initialDate={date}/></>}
      {error&&<p role="alert">{error}</p>}<WriteStatus client={client} close={close}/>
      <Button type="submit" disabled={locked||checking||!edit||!reason.trim()}>{preview?m.cxSubmit:m.cxCheck}</Button>
    </form></Dialog>;
}
