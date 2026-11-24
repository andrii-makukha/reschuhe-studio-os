"use client";
import {useEffect,useState} from 'react';
import {Button,Dialog,FormField,Select,TextInput} from '@/components/ui/controls';
import {useStaffAccess} from '@/staff-access/access-provider';
import {useLocalization} from '@/localization/localization-provider';
import {formatDate,formatPairQuantity,formatPieceQuantity} from '@/localization/formatting';
import {useResponsibility} from './responsibility-provider';
import type {LotAction,LotCommand,QueueLot,Target,ResponsibilityEvent} from './queue-contract';

type Mode='split'|'assign'|'transfer'|'history';
function Editor({lot,mode,close}:{lot:QueueLot;mode:Mode;close:()=>void}){
 const {messages:m,locale}=useLocalization(),{read,send,feedback}=useResponsibility();
 const [targets,setTargets]=useState<Target[]|null>(null),[history,setHistory]=useState<ResponsibilityEvent[]>([]),[before,setBefore]=useState<number|null>(null),[cursor,setCursor]=useState<number|undefined>(),[failed,setFailed]=useState(false),[origin,setOrigin]=useState<{first:number;second:number}|null>(null);
 const [target,setTarget]=useState(''),[reason,setReason]=useState(''),[first,setFirst]=useState('');
 const historyLabels={claim:m.qClaim,assign:m.qAssign,transfer:m.qTransfer,split:m.qSplit};
 const fmt=lot.unit==='pair'?formatPairQuantity:formatPieceQuantity;
 const n=Number(first),second=lot.quantity-n,valid=Number.isSafeInteger(n)&&n>0&&second>0;
 useEffect(()=>{
  const ac=new AbortController();
  if(mode==='assign'||mode==='transfer')void read<Target[]>({action:'targets',lotId:lot.id},ac.signal).then(v=>{if(!ac.signal.aborted)setTargets(v);}).catch(()=>{if(!ac.signal.aborted)setFailed(true);});
  if(mode==='history')void read<{events:ResponsibilityEvent[];origin:{first:number;second:number}|null}>({action:'history',lotId:lot.id,...(cursor?{before:cursor}:{})},ac.signal).then(result=>{
   const v=result.events;if(!ac.signal.aborted){setOrigin(result.origin);setHistory(prev=>cursor?[...prev,...v]:v);setBefore(v.length===30?v.at(-1)!.version:null);}
  }).catch(()=>{if(!ac.signal.aborted)setFailed(true);});
  return()=>ac.abort();
 },[mode,read,lot.id,cursor]);
 return <Dialog open onClose={close} title={mode==='history'?m.qHistory:historyLabels[mode]} closeLabel={m.close}>
  <p>{lot.orderNumber} · {m.queuePosition} {lot.position}{lot.part?'.'+lot.part:''} · {fmt(lot.quantity,locale)}</p>
  {failed?<p role="alert">{m.queueTry}</p>:mode==='history'?<>{origin&&<p>{m.qSplit}: {fmt(origin.first+origin.second,locale)} → {fmt(origin.first,locale)} + {fmt(origin.second,locale)}</p>}<ol className="queue-history">{history.map(v=><li key={v.version}>
   <strong>{historyLabels[v.action]}</strong> · {v.actor} · {formatDate(v.at,locale,{dateStyle:'short',timeStyle:'short'})}
   {v.toName&&<p>{v.fromName&&v.fromName+' → '}{v.toName}</p>}{v.reason&&<p>{v.reason}</p>}{v.first&&<p>{v.first} + {v.second}</p>}</li>)}</ol>
   {before&&<Button variant="secondary" onClick={()=>setCursor(before)}>{m.qEarlier}</Button>}</>:
  <form onSubmit={e=>{e.preventDefault();const body:LotCommand={action:mode,lotId:lot.id,expectedVersion:lot.version,commandId:crypto.randomUUID(),
    ...(mode==='split'?{first:n,second}:{targetId:target}),...(mode==='transfer'?{reason:reason.trim()}:{})};void send(body);close();}}>
   {mode==='split'?<><FormField label={m.qFirst}>{id=><TextInput id={id} type="number" min={1} max={lot.quantity-1} step="1" required value={first} onChange={e=>setFirst(e.target.value)}/>}</FormField>
    <p role="status">{m.qSecond}: {valid?fmt(second,locale):'—'}</p></>:
    <FormField label={m.qEmployee}>{id=><Select id={id} value={target} onChange={e=>setTarget(e.target.value)} required><option value="">{m.qSelect}</option>{targets?.map(t=><option key={t.id} value={t.id}>{t.name}</option>)}</Select>}</FormField>}
   {mode==='transfer'&&<FormField label={m.qReason}>{id=><TextInput id={id} required maxLength={400} value={reason} onChange={e=>setReason(e.target.value)}/>}</FormField>}
   <Button type="submit" disabled={feedback==='pending'||feedback==='unknown'||(mode==='split'?!valid:!target)||(mode==='transfer'&&!reason.trim())}>{m.qConfirm}</Button>
  </form>}
 </Dialog>;
}
export function LotControls({lot}:{lot:QueueLot}){
 const {messages:m}=useLocalization(),{hasPermission}=useStaffAccess(),{send,feedback,clear}=useResponsibility();
 // Freeze the displayed lot version when opening a form. Polling must not silently retarget consent.
 const [editor,setEditor]=useState<{mode:Mode;lot:QueueLot}|null>(null);
 const locked=lot.drying?.ended===null||(!!lot.review&&lot.review.kind!=='release')||feedback==='pending'||feedback==='unknown';
 const running=Object.values(lot.treatments).some(work=>work.state==='running');
 const open=(mode:Mode)=>{clear();setEditor({mode,lot});};
 const label:Partial<Record<LotAction,string>>={claim:m.qClaim,assign:m.qAssign,transfer:m.qTransfer,split:m.qSplit};
 return <div className="queue-actions">
 {lot.state==='waiting'&&hasPermission('processing:claim')&&<Button disabled={locked} onClick={()=>void send({action:'claim',lotId:lot.id,expectedVersion:lot.version,commandId:crypto.randomUUID()})}>{label.claim}</Button>}
 {(['assign','transfer','split'] as const).filter(action=>hasPermission(`processing:${action}`)&&(action==='transfer'?lot.state==='assigned'&&!['ready','review'].includes(lot.quality.stage):lot.state==='waiting')&&(action!=='split'||!lot.assetNumber&&!lot.part&&lot.quantity>1)).map(action=><Button key={action} disabled={locked||(action==='transfer'&&running)} title={action==='transfer'&&running?m.workPauseRequired:undefined} variant="secondary"  onClick={()=>open(action)}>{label[action]}</Button>)}
 {(lot.version>0||lot.part>0)&&<Button variant="ghost" onClick={()=>open('history')}>{m.qHistory}</Button>}
 {editor&&<Editor lot={editor.lot} mode={editor.mode} close={()=>setEditor(null)}/>}
 </div>;
}
