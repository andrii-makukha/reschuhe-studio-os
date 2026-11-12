"use client";
import {useEffect,useState} from 'react';
import {useLocalization} from '@/localization/localization-provider';
import {formatNumber,formatPairQuantity,formatPieceQuantity} from '@/localization/formatting';
import {useResponsibility} from './responsibility-provider';
import type {OrderProcessingSummary} from './queue-contract';
export function LiveProcessingSummary({orderId,initial}:{orderId:string;initial:OrderProcessingSummary}){
 const {messages:m,locale}=useLocalization(),{read,revision}=useResponsibility();
 const [value,setValue]=useState<OrderProcessingSummary|null>(initial);
 useEffect(()=>{
  const controller=new AbortController();let busy=false;
  async function refresh(){if(busy||document.hidden)return;busy=true;
   try{const v=await read<OrderProcessingSummary>({action:'progress',orderId},controller.signal);if(!controller.signal.aborted)setValue(v);}
   catch{if(!controller.signal.aborted)setValue(null);}finally{busy=false;}}
  void refresh();
  const timer=setInterval(refresh,5000);window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);
  return()=>{controller.abort();clearInterval(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);};
 },[read,orderId,revision]);
 return <section className="panel" data-testid="order-processing-summary"><p className="eyebrow">{m.navProcessing}</p>
  {!value?<p role="status">{m.queueTry}</p>:<><h2>{value.production==='HandedOver'?m.puComplete:value.production==='PartiallyHandedOver'?m.puPartial:value.production==='ReadyForPickup'?m.qcReady:value.production==='QualityControl'?m.qcTitle:value.production==='InProcessing'?m.qcActive:value.state==='waiting'?m.queueWaiting:value.state==='assigned'?m.queueAssigned:m.queuePartial}</h2>
  <p>{m.queueLots}: {formatNumber(value.lots,locale)} · {m.queueAssigned}: {formatNumber(value.assigned,locale)}</p>
  {(['ready','review','rework'] as const).map(k=>{const q=value.quality[k];return q.pairs||q.pieces?<p key={k}>{({ready:m.qcReady,review:m.qcReview,rework:m.qcRework})[k]} · {[q.pairs?formatPairQuantity(q.pairs,locale):null,q.pieces?formatPieceQuantity(q.pieces,locale):null].filter(Boolean).join(' · ')}</p>:null;})}
  {(value.handed.pairs+value.handed.pieces)>0&&<p>{m.puIssued} · {[value.handed.pairs?formatPairQuantity(value.handed.pairs,locale):null,value.handed.pieces?formatPieceQuantity(value.handed.pieces,locale):null].filter(Boolean).join(' · ')}</p>}
  <p>{m.workDoneCount} · {value.work.finished} / {value.work.required}{value.work.running>0&&' · '+m.workRunning+' '+value.work.running}{value.work.paused>0&&' · '+m.workPaused+' '+value.work.paused}</p>
  <p>{[value.pairs?formatPairQuantity(value.pairs,locale):null,value.pieces?formatPieceQuantity(value.pieces,locale):null].filter(Boolean).join(' · ')}</p></>}
 </section>;
}
