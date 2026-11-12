"use client";

import { useResponsibility } from './responsibility-provider';
import { BatchRhythm } from './batch-rhythm';
import { AtelierScene, type CastPart } from '@/atelier/glass-cast';
import { useLocalization } from '@/localization/localization-provider';
import { formatPairQuantity, formatPieceQuantity } from '@/localization/formatting';
import type { QueueLot } from './queue-contract';

function phase(lot:QueueLot):CastPart['state'] {
  if(lot.quality.stage!=='working')return lot.quality.stage;
  const states=lot.services.map(s=>lot.treatments[s.lineId]?.state??'waiting');
  if(states.includes('running'))return 'running';
  if(states.includes('paused'))return 'paused';
  if(states.length&&states.every(s=>s==='finished'))return 'finished';
  return 'waiting';
}

// Groups only the authorized rows on the current queue page, never merges different order positions.
export function BatchCast({lots,observedAt}:{lots:QueueLot[];observedAt:number}) {
  const {messages:m,locale}=useLocalization();
  const {view:queueView,updateView}=useResponsibility();
  const {group:selection,focusedLot:focus,panel:view}=queueView;
  const groups=new Map<string,QueueLot[]>();
  lots.forEach(l=>{const k=[l.orderNumber,l.position,l.unit].join('/');groups.set(k,[...(groups.get(k)??[]),l]);});
  const chosen=groups.has(selection)?selection:groups.keys().next().value;
  const group=(chosen?groups.get(chosen):[])?.slice().sort((a,b)=>a.part-b.part)??[];
  const parts=group.map(l=>({id:l.id,quantity:l.quantity,state:phase(l)}));
  const selected=group.find(l=>l.id===focus),lot=group[0],quantity=parts.reduce((n,p)=>n+p.quantity,0);
  const count=lot?.unit==='piece'?formatPieceQuantity:formatPairQuantity;
  const labels={ready:m.qcReady,rework:m.qcRework,review:m.qcReview,waiting:m.queueWaiting,running:m.workRunning,paused:m.workPaused,finished:m.workFinished};
  return <div className="atelier-deck" data-testid="batch-cast">
    <div className="atelier-deck-head"><p className="atelier-edition">{m.atelierVisible}</p>
    {groups.size>1&&<label>{m.atelierPosition} <select value={chosen} onChange={e=>{updateView({group:e.target.value,focusedLot:undefined});}}>
      {Array.from(groups,([key,items])=><option key={key} value={key}>{items[0]!.orderNumber} · {m.queuePosition} {items[0]!.position}</option>)}</select></label>}</div>
    {lot&&<div className="atelier-views" role="group" aria-label={m.queueTitle}><button type="button" aria-pressed={view==='cast'} onClick={()=>updateView({panel:'cast'})}>{m.atelierCastTab}</button><button type="button" aria-pressed={view==='rhythm'} onClick={()=>updateView({panel:'rhythm'})}>{m.atelierRhythm}</button></div>}
    {view==='rhythm'&&lot?<BatchRhythm lots={group} observedAt={observedAt}/>:<AtelierScene variant="batch" lead={lot?m.atelierCast:m.atelierEntry} accent={lot?m.atelierBatch:m.atelierEntryAccent} parts={parts} focus={selected?.id}
      caption={lot?lot.orderNumber+' · '+m.queuePosition+' '+lot.position:undefined}
      legend={lot?(quantity===30&&lot.unit==='pair'?m.atelierOne:m.atelierScale):undefined}>
      {lot&&<strong className="atelier-quantity">{count(quantity,locale)}</strong>}
    </AtelierScene>}
    {lot&&view==='cast'&&<div className="atelier-lots">{group.map((l,i)=><button key={l.id} type="button" data-phase={parts[i]!.state} aria-pressed={selected?.id===l.id}
      onClick={()=>updateView({group:chosen,focusedLot:selected?.id===l.id?undefined:l.id})}><i aria-hidden="true"/><span><b>{m.queuePosition} {l.position}{l.part?'.'+l.part:''} · {count(l.quantity,locale)}</b>
      <small>{labels[parts[i]!.state]}{l.assignee?' · '+l.assignee:''}</small></span></button>)}
      {selected&&<a href={'#queue-lot-'+selected.id}>{m.atelierToCard} ↓</a>}</div>}
  </div>;
}
