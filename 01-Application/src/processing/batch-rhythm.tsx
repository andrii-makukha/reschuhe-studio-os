"use client";
import { useLocalization } from '@/localization/localization-provider';
import { formatPairQuantity,formatPieceQuantity } from '@/localization/formatting';
import type { QueueLot } from './queue-contract';

export function BatchRhythm({lots,observedAt}:{lots:QueueLot[];observedAt:number}){
 const {messages:m,locale}=useLocalization();
 const rows=lots.flatMap(lot=>lot.services.flatMap(service=>{
    const status=lot.treatments[service.lineId];
    return (status?.workers??[]).map((w,index)=>({key:[lot.id,service.lineId,index].join('/'),who:w.name,
      label:(lot.unit==='pair'?formatPairQuantity:formatPieceQuantity)(lot.quantity,locale)+' · '+(locale==='ru'?service.nameRu:service.nameDe),
      ms:w.closedMs+(w.activeSince===null?0:Math.max(0,observedAt-w.activeSince)),active:w.activeSince!==null}));
 }));
 const total=rows.reduce((n,r)=>n+r.ms,0);
 return <section className="atelier-rhythm" data-testid="batch-rhythm"><p className="atelier-edition">{m.atelierEdition}</p><h2>{m.atelierRhythm}</h2>
 <p>{m.atelierRhythmNote}</p>{rows.length?<ol>{rows.map(r=>{
    const seconds=Math.floor(r.ms/1000);
    return <li key={r.key} data-active={r.active}><div><strong>{r.who}</strong><span>{r.label}</span>
     <b>{[Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,'0')).join(':')}</b></div>
     <div className="rhythm-track" aria-hidden="true"><i style={{transform:'scaleX('+(total?r.ms/total:0)+')'}}/></div></li>;
 })}</ol>:<p className="rhythm-empty">{m.atelierRhythmEmpty}</p>}</section>;
}
