"use client";
import { useEffect, useState } from 'react';
import { Button, Dialog, FormField, TextInput } from '@/components/ui/controls';
import { useLocalization } from '@/localization/localization-provider';
import { formatDate, formatPairQuantity, formatPieceQuantity } from '@/localization/formatting';
import { useStaffAccess } from '@/staff-access/access-provider';
import { useResponsibility } from './responsibility-provider';
import { ReviewSteps } from './work-review-card';
import type { QueueService, QueueLot, TreatmentFact, TreatmentCommand, WorkerTime } from './queue-contract';

function duration(ms:number) {
  const seconds=Math.floor(Math.max(0,ms)/1000);
  return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,'0')).join(':');
}
function Clock({worker,observedAt}:{worker:WorkerTime;observedAt:number}) {
  const [tick,setTick]=useState({sample:0,delta:0});
  useEffect(()=>{
    if(worker.activeSince===null)return;
    const baseline=performance.now();
    const timer=window.setInterval(()=>{
      if(!document.hidden)setTick({sample:observedAt,delta:performance.now()-baseline});
    },500);
    return ()=>clearInterval(timer);
  },[observedAt,worker.activeSince]);
  const delta=tick.sample===observedAt?tick.delta:0;
  const openMs=worker.activeSince===null?0:Math.max(0,observedAt+delta-worker.activeSince);
  return <div className="work-credit"><span>{worker.name}</span><span className="work-time" role="timer">{duration(worker.closedMs+openMs)}</span></div>;
}

function History({lotId,lineId}:{lotId:string;lineId:string}){
  const {messages:m,locale}=useLocalization();
  const {read}=useResponsibility();
  const [facts,setFacts]=useState<TreatmentFact[]>([]);
  const [cursor,setCursor]=useState<number>();
  const [more,setMore]=useState(false),[error,setError]=useState(false),[loaded,setLoaded]=useState(false);
  useEffect(()=>{
    const abort=new AbortController();
    void read<TreatmentFact[]>({action:'work-history',lotId,lineId,...(cursor?{before:cursor}:{})},abort.signal)
      .then(rows=>{if(!abort.signal.aborted){setFacts(old=>cursor?[...old,...rows]:rows);setMore(rows.length===30);setLoaded(true);}})
      .catch(()=>{if(!abort.signal.aborted)setError(true);});
    return ()=>abort.abort();
  },[read,lotId,lineId,cursor]);
  const labels={start:m.workStart,pause:m.workPause,resume:m.workResume,finish:m.workFinish};
  if(error)return <p role="alert">{m.queueTry}</p>;
  if(!loaded)return <p>{m.stateLoading}</p>;
  return <>{!facts.length&&<p>{m.workNoEvents}</p>}<ol className="queue-history">{facts.map(f=><li key={f.version}>
    <strong>{f.review?m.reviewStop:labels[f.action]}</strong> · {m.qcAttempt} {f.attempt} · {formatDate(f.at,locale,{dateStyle:'short',timeStyle:'medium'})}
    <p>{f.performer}{(f.action==='pause'||f.action==='finish')&&' · '+duration(f.creditMs)}</p>
    {f.actor!==f.performer&&<p>{m.workRecordedBy} · {f.actor}</p>}{f.review?<ReviewSteps steps={f.review}/>:f.reason&&<p>{f.reason}</p>}
  </li>)}</ol>{more&&<Button variant="secondary" onClick={()=>setCursor(facts.at(-1)?.version)}>{m.qEarlier}</Button>}</>;
}

export function TreatmentCard({lot,service,observedAt}:{lot:QueueLot;service:QueueService;observedAt:number}){
  const {messages:m,locale}=useLocalization(),{hasPermission}=useStaffAccess();
  const {send,feedback}=useResponsibility();
  const work=lot.treatments[service.lineId];
  const [dialog,setDialog]=useState<{mode:'history'|'pause'|'finish'|'stop-review';version:number;assignment:number}|null>(null);
  const [reason,setReason]=useState('');
  const name=locale==='ru'?service.nameRu:service.nameDe;
  const description=locale==='ru'?service.descriptionRu:service.descriptionDe;
  const mine=lot.mine&&hasPermission('processing:work');
  const recovery=hasPermission('processing:pause-others');
  const held=!!lot.review&&lot.review.kind!=='release';
  const locked=lot.drying?.ended===null||held||feedback==='pending'||feedback==='unknown';
  const state=work?.state??'waiting';
  const labels={redo:m.qcRework,waiting:m.queueWaiting,running:m.workRunning,paused:m.workPaused,finished:m.workFinished};
  const open=(mode:'history'|'pause'|'finish'|'stop-review')=>{
    setReason('');setDialog({mode,version:work?.version??0,assignment:lot.version});
  };
  function submit(action:TreatmentCommand['action']){
    const body:TreatmentCommand={action,lotId:lot.id,lineId:service.lineId,expectedVersion:dialog?.version??work?.version??0,
      assignmentVersion:dialog?.assignment??lot.version,commandId:crypto.randomUUID(),...((action==='pause'||action==='stop-review')?{reason:reason.trim()}:{})};
    void send(body);setDialog(null);
  }
  return <section className="work-service" data-state={state} data-testid="work-service" data-line-id={service.lineId}>
    <div className="work-heading"><strong>{name}</strong>{(lot.assignee||work)&&<span className="work-state"><i aria-hidden="true"/>{labels[state]}{work&&work.attempt>1?' · '+m.qcAttempt+' '+work.attempt:''}</span>}</div>
    {description&&<p className="work-description">{description}</p>}
    {work&&work.workers.length>0&&<div className="work-clocks" aria-label={m.workTime}><small>{m.workTime}</small>
      {work.workers.map((worker,index)=><Clock key={index} worker={worker} observedAt={observedAt}/>)}</div>}
    {state==='paused'&&!held&&work?.reason&&<p className="work-pause-note">{m.workReason} · {work.reason}</p>}
    <div className="queue-actions">
      {mine&&state==='redo'&&<Button disabled={locked} onClick={()=>submit('start')}>{m.qcStartRedo}</Button>}
      {mine&&state==='waiting'&&<Button disabled={locked} onClick={()=>submit('start')}>{m.workStart}</Button>}
      {(mine||recovery)&&state==='running'&&<Button variant="secondary" disabled={locked} onClick={()=>open('pause')}>{m.workPause}</Button>}
      {mine&&state==='running'&&<Button variant="secondary" disabled={locked} onClick={()=>open('stop-review')}>{m.reviewStop}</Button>}
      {mine&&state==='paused'&&<Button disabled={locked} onClick={()=>submit('resume')}>{m.workResume}</Button>}
      {mine&&state==='running'&&<Button disabled={locked} onClick={()=>open('finish')}>{m.workFinish}</Button>}
      {work&&<Button variant="ghost" onClick={()=>open('history')}>{m.workHistory}</Button>}
    </div>
    {dialog&&<Dialog open title={dialog.mode==='history'?m.workHistory:dialog.mode==='pause'?m.workPause:dialog.mode==='stop-review'?m.reviewStop:m.workFinish} closeLabel={m.close} onClose={()=>setDialog(null)}>
      <p><strong>{name}</strong> · {lot.orderNumber} · {lot.unit==='pair'?formatPairQuantity(lot.quantity,locale):formatPieceQuantity(lot.quantity,locale)}</p>
      {dialog.mode==='history'?<History lotId={lot.id} lineId={service.lineId}/>:<form onSubmit={e=>{e.preventDefault();if(dialog.mode!=='history')submit(dialog.mode);}}>
        {(dialog.mode==='pause'||dialog.mode==='stop-review')&&<FormField label={dialog.mode==='pause'?m.workReason:m.reviewReason}>{id=><TextInput id={id} required maxLength={400} value={reason} onChange={e=>setReason(e.target.value)}/>}</FormField>}
        <Button type="submit" disabled={locked||((dialog.mode==='pause'||dialog.mode==='stop-review')&&!reason.trim())}>{m.qConfirm}</Button>
      </form>}
    </Dialog>}
  </section>;
}
