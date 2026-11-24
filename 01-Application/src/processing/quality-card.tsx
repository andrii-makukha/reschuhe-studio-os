"use client";
import {useState,useEffect} from 'react';
import {Button,Dialog,FormField,TextInput} from '@/components/ui/controls';
import {useLocalization} from '@/localization/localization-provider';
import {formatDate,formatPairQuantity,formatPieceQuantity} from '@/localization/formatting';
import {useStaffAccess} from '@/staff-access/access-provider';
import {useResponsibility} from './responsibility-provider';
import type {QueueLot,QualityAction,QualityFact,QualityCommand} from './queue-contract';

function QualityEditor({lot,action,close}:{lot:QueueLot;action:QualityAction|'qc-history';close:()=>void}){
 const {messages:m,locale}=useLocalization(),{send,feedback,read}=useResponsibility();
 const [lines,setLines]=useState<string[]>([]),[reason,setReason]=useState(''),[instruction,setInstruction]=useState(''),[self,setSelf]=useState('');
 const [facts,setFacts]=useState<QualityFact[]>([]),[cursor,setCursor]=useState<number>(),[more,setMore]=useState(false),[error,setError]=useState(false);
 useEffect(()=>{
  if(action!=='qc-history')return;
  const ac=new AbortController();
  void read<QualityFact[]>({action,lotId:lot.id,...(cursor?{before:cursor}:{})},ac.signal).then(rows=>{
   if(!ac.signal.aborted){setFacts(old=>cursor?[...old,...rows]:rows);setMore(rows.length===30);}
  }).catch(()=>{if(!ac.signal.aborted)setError(true);});return()=>ac.abort();
 },[read,action,lot.id,cursor]);
 const q=lot.quality,isReturn=action==='qc-return',selfCheck=action!=='qc-submit'&&q.selfReview;
 const title={'qc-submit':q.version?m.qcAgain:m.qcSubmit,'qc-return':m.qcReturn,'qc-pass':m.qcPass,'qc-history':m.qcHistory}[action];
 const fmt=lot.unit==='pair'?formatPairQuantity:formatPieceQuantity;
 const serviceName=(id:string)=>{const s=lot.services.find(v=>v.lineId===id)!;return locale==='ru'?s.nameRu:s.nameDe;};
 function save(){
  if(action==='qc-history')return;
  const body:QualityCommand={action,lotId:lot.id,expectedVersion:q.version,assignmentVersion:lot.version,scopeKey:q.scopeKey,commandId:crypto.randomUUID(),
   detail:{...(isReturn?{lines,reason:reason.trim(),instruction:instruction.trim()}:{}),...(selfCheck?{selfReason:self.trim()}:{})}};
  void send(body);close();
 }
 return <Dialog open onClose={close} title={title} closeLabel={m.close}>
  <p><strong>{fmt(lot.quantity,locale)}</strong> · {lot.orderNumber} · {m.queuePosition} {lot.position}{lot.part?'.'+lot.part:''}</p>
  {action==='qc-history'?<>{error&&<p role="alert">{m.queueTry}</p>}<ol className="queue-history">{facts.map(f=><li key={f.version}>
    <strong>{({'qc-pass':m.qcPass,'qc-return':m.qcReturn,'qc-submit':m.qcSubmit})[f.kind]}</strong> · {f.actor} · {formatDate(f.at,locale,{dateStyle:'short',timeStyle:'short'})}
    {f.selfReason&&<p>{m.qcSelf}: {f.selfReason}</p>}{f.reason&&<p>{f.lines.map(serviceName).join(', ')} · {f.reason}</p>}{f.instruction&&<p>{f.instruction}</p>}
  </li>)}</ol>{more&&<Button variant="secondary" onClick={()=>setCursor(facts.at(-1)?.version)}>{m.qEarlier}</Button>}</>:<form className="qc-form" onSubmit={e=>{e.preventDefault();save();}}>
    {isReturn?<><fieldset><legend>{m.qcSelect}</legend>{lot.services.map(s=><label key={s.lineId}><input type="checkbox" checked={lines.includes(s.lineId)}
      onChange={e=>setLines(old=>e.target.checked?[...old,s.lineId]:old.filter(id=>id!==s.lineId))}/>{serviceName(s.lineId)}</label>)}</fieldset>
      <FormField label={m.qcWhy}>{id=><TextInput id={id} required value={reason} maxLength={400} onChange={e=>setReason(e.target.value)}/>}</FormField>
      <FormField label={m.qcTask}>{id=><TextInput id={id} required value={instruction} maxLength={400} onChange={e=>setInstruction(e.target.value)}/>}</FormField>
    </>:<><p>{m.qcPassHint}</p><ul>{lot.services.map(s=><li key={s.lineId}>{serviceName(s.lineId)} · {m.qcAttempt} {lot.treatments[s.lineId]?.attempt}</li>)}</ul></>}
    {selfCheck&&<div><strong>{m.qcSelf}</strong><FormField label={m.qcSelfWhy}>{id=><TextInput id={id} required maxLength={400} value={self} onChange={e=>setSelf(e.target.value)}/>}</FormField></div>}
    <Button type="submit" disabled={feedback==='pending'||feedback==='unknown'||(isReturn&&(!lines.length||!reason.trim()||!instruction.trim()))||(selfCheck&&!self.trim())}>{m.qConfirm}</Button>
  </form>}
 </Dialog>;
}
export function QualityCard({lot}:{lot:QueueLot}){
 const {messages:m,locale}=useLocalization(),{hasPermission}=useStaffAccess(),{feedback}=useResponsibility();
 const [editor,setEditor]=useState<{action:QualityAction|'qc-history';lot:QueueLot}|null>(null);
 const q=lot.quality,reviewer=hasPermission('processing:quality'),locked=lot.drying?.ended===null||feedback==='pending'||feedback==='unknown';
 if(!q.canSubmit&&q.stage==='working'&&!editor)return null;
 const open=(action:QualityAction|'qc-history')=>setEditor({lot,action});
 const stage=q.stage==='review'?(q.cycle>1?m.qcRepeat:m.qcReview):q.stage==='ready'?m.qcReady:q.stage==='rework'?m.qcRework:m.qcTitle;
 return <section className="qc-card" data-stage={q.stage} data-testid="quality-card">
  <div key={q.stage} className="qc-sheet"><p className="eyebrow">{m.qcTitle} · {String(q.cycle).padStart(2,'0')}</p><h4>{stage}</h4>
  {q.task&&<><strong>{lot.services.filter(s=>q.task!.lines.includes(s.lineId)).map(s=>locale==='ru'?s.nameRu:s.nameDe).join(', ')}</strong>
   <dl><dt>{m.qcWhy}</dt><dd>{q.task.reason}</dd><dt>{m.qcTask}</dt><dd>{q.task.instruction}</dd></dl></>}
  {q.canSubmit&&<p>{m.qcHelp}</p>}
  <div className="queue-actions">
   {lot.mine&&q.canSubmit&&<Button disabled={locked} onClick={()=>open('qc-submit')}>{q.version?m.qcAgain:m.qcSubmit}</Button>}
   {reviewer&&q.stage==='review'&&(!q.selfReview||hasPermission('processing:self-quality'))&&<>
    {q.selfReview&&<strong>{m.qcSelf}</strong>}<Button disabled={locked} onClick={()=>open('qc-pass')}>{m.qcPass}</Button>
    <Button variant="secondary" disabled={locked} onClick={()=>open('qc-return')}>{m.qcReturn}</Button></>}
   {reviewer&&q.version>0&&<Button variant="ghost" onClick={()=>open('qc-history')}>{m.qcHistory}</Button>}
  </div></div>
  {editor&&<QualityEditor lot={editor.lot} action={editor.action} close={()=>setEditor(null)}/>}
 </section>;
}
