"use client";
import { formatCents } from '@/service-pricing/pricing-presentation';
import { useState } from 'react';
import { useShiftRequest } from '@/shifts/shift-control-bar';
import { VisitPhotos } from '@/passport/visit-gallery';
import { CustomerWorkspaceLink as Link } from '@/customer-workspace/customer-workspace-link';
import { Badge, Button, FormField, PageHeader, Select, TextInput } from '@/components/ui/controls';import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { useLocalization } from '@/localization/localization-provider';
import { formatDate, formatNumber, formatPairQuantity, formatPieceQuantity } from '@/localization/formatting';
import { MotionRegion } from '@/motion/motion-region';
import { initialQueueQuery, queueDueFilters, type QueueLot, type QueueQuery } from './queue-contract';
import { useQueue } from './use-queue';
import {useResponsibility} from './responsibility-provider';
import { WorkReviewCard } from './work-review-card';
import { TreatmentCard } from './treatment-card';
import {QualityCard} from './quality-card';
import {LotControls} from './lot-controls';
import {LotMaterial} from '@/inventory/stock-panel';
import type {Material} from '@/inventory/materials';
import { LotDrying } from './drying-card';
import type {DryingPlace} from './queue-contract';
import { BatchCast } from './batch-cast';
import './queue.css';

function Lot({ lot, today, observedAt,places,materials }: { materials:Material[]; places:DryingPlace[]; lot: QueueLot; today: string; observedAt:number }) {
  const { messages:m, locale } = useLocalization();
  const [photos,setPhotos]=useState(false);
  const format = lot.unit === 'pair' ? formatPairQuantity : formatPieceQuantity;
  return <li className="queue-lot" data-testid="queue-lot" data-lot-id={lot.id}><article id={'queue-lot-'+lot.id} tabIndex={-1}>
    <header><div><p className="eyebrow">{lot.orderNumber} · {m.queuePosition} {lot.position}{lot.part?'.'+lot.part:''}</p>
      <h3>{lot.assetNumber ?? m.orderGroupNoAsset}</h3><span className="technical-id">{lot.tag}{lot.shelf&&' · '+lot.shelf}</span></div><Badge tone={lot.assignee?'success':'neutral'}>{lot.assignee?m.queueAssigned+' · '+lot.assignee:m.queueWaiting}</Badge></header>
    <p className="queue-scope"><strong>{format(lot.quantity,locale)}</strong> · {lot.category}{lot.material && <> · {lot.material}</>}</p>
    {lot.express && <div className="queue-express" data-testid="queue-express"><Badge tone="warning">{m.expressPriority}</Badge>
      {lot.expressPrice && <span data-testid="queue-express-price">{m.expressOrderTotal} <strong>{formatCents(lot.expressPrice.orderGrossCents,locale)}</strong>
        {' · '}{m.expressIncludedFee} {formatCents(lot.expressPrice.surchargeCents,locale)}</span>}</div>}
    <p className="queue-term"><span>{m.queueDue}</span>{' '}{lot.dueDate ? <time dateTime={lot.dueDate}>{formatDate(new Date(lot.dueDate+'T12:00:00Z'),locale)}</time> : m.queueUndated}
      {lot.dueDate && lot.dueDate <= today && <> · <strong>{lot.dueDate === today ? m.queueToday : m.queueOverdue}</strong></>}</p>
    {lot.reassignmentRequired&&<p className="inline-notice" role="status">{m.qReassignment}</p>}
    {lot.review&&<WorkReviewCard key={lot.review.id} lotId={lot.id} review={lot.review} service={lot.services.find(s=>s.lineId===lot.review?.lineId)?.[locale==='ru'?'nameRu':'nameDe']??''}/>}
    <LotMaterial key={lot.id+':'+lot.version+':'+lot.quality.version} lot={lot} cards={materials}/>
    <LotDrying lot={lot} now={observedAt} places={places}/>
    <QualityCard lot={lot}/>
    <h4>{m.queueServices}</h4><ul className="work-services">{lot.services.map(service=><li key={service.lineId}>
      <TreatmentCard lot={lot} service={service} observedAt={observedAt}/>
    </li>)}</ul>
    {(lot.condition || lot.observations) && <details><summary>{m.queueIntake}</summary>
      {lot.condition && <p><strong>{m.queueCondition}: </strong>{lot.condition}</p>}
      {lot.observations && <p><strong>{m.queueNotes}: </strong>{lot.observations}</p>}</details>}
    {lot.assetNumber&&lot.mine&&lot.part===0&&<div className="pp-work-visit"><Button variant="secondary" aria-expanded={photos} onClick={()=>setPhotos(v=>!v)}>{photos?m.ppHide:m.ppPhotos}</Button>
      {photos&&<VisitPhotos visit={lot.id} number={lot.orderNumber} desk={false}/>}</div>}
    <LotControls lot={lot}/>
  </article></li>;
}

export function ProcessingQueue() {
  const { messages:m, locale } = useLocalization();
  const {view,updateView,feedback,retry,revision,resumeAfterShift}=useResponsibility();
  const shiftRequest=useShiftRequest(),[starting,setStarting]=useState(false),[startCommand]=useState(()=>crypto.randomUUID());
  // F74 §3.2: "start shift and work" is two marks, each with its own command id; a retry after a lost answer starts no second shift.
  async function startShiftAndWork(){
    if(starting)return;setStarting(true);
    try{const current=await shiftRequest<{version:number;state:string}>({action:'control'});
      if(current.state==='off')await shiftRequest({action:'start',expectedVersion:current.version,commandId:startCommand});
      await resumeAfterShift();}
    catch{/* The notice stays; the link to Shifts remains. */}
    finally{setStarting(false);}
  }
  const {filter,search}=view;
  const setFilter=(value:QueueQuery)=>updateView({filter:value});
  const { page, error, permitted, reload, refreshing } = useQueue(filter,revision);
  const feedbackText={equipmentFault:m.dryFault,stockShort:m.stockShort,dryingActive:m.dryRemoveFirst,dryingBusy:m.dryBusy,generalActive:m.gwFinishFirst,reviewRequired:m.reviewPending,pending:m.qSaving,unknown:m.qUnknown,done:m.qSaved,conflict:m.qConflict,invalid:m.qInvalid,splitDenied:m.qSplitDenied,target:m.qTargetInvalid,expired:m.qExpired,busyWorker:m.workBusyWorker,busyLot:m.workBusyLot,pauseRequired:m.workPauseRequired,clockConflict:m.workClockConflict,shiftRequired:m.shRequired,alreadyIssued:m.puAlready,notReady:m.puNotReady,retired:m.puRetired,shelf:m.puShelfMissing,wrongOrder:m.puWrongOrder,notIssued:m.acNotIssued,activeVisit:m.acBusy,archived:m.acArchived,claimClosed:m.acAlreadyClosed};
  const labels = { all:m.filterAll, overdue:m.queueOverdue, today:m.queueToday, later:m.queueLater, undated:m.queueUndated };
  const filtered = !!filter.query || filter.due !== 'all' || filter.state !== 'all' || filter.scope!=='all';
  const reset = () => { updateView({search:'',filter:initialQueueQuery,group:'',focusedLot:undefined,panel:'cast'}); };
  if (!permitted) return <ErrorState title={m.accessDeniedTitle} description={m.accessDeniedDescription}/>;
  return <><PageHeader title={m.queueTitle} eyebrow={m.navProcessing} description={m.queueIntro}/>


    <BatchCast lots={page?.lots??[]} observedAt={page?.observedAt??0}/>
    <section className="panel panel-table" data-testid="processing-queue">
      <div className="queue-scopes" role="group" aria-label={m.queueTitle}>{(['all','available','mine'] as const).map(scope=><Button key={scope} variant={scope===filter.scope?'primary':'secondary'} aria-pressed={scope===filter.scope} onClick={()=>setFilter({...filter,scope,offset:0})}>{scope==='mine'?m.qMine:scope==='available'?m.qAvailable:m.filterAll}</Button>)}</div>
      {feedback&&<div className="inline-notice" role="status">{feedbackText[feedback]} {feedback==='shiftRequired'&&<><Button disabled={starting} onClick={()=>void startShiftAndWork()} data-testid="start-shift-and-work">{m.f74StartShiftAndWork}</Button> <Link href="/shifts">{m.shTitle} →</Link></>} {feedback==='unknown'&&<Button variant="secondary" onClick={()=>void retry()}>{m.retry}</Button>}</div>}
      <form className="table-toolbar"  onSubmit={e => { e.preventDefault(); setFilter({...filter,query:search.trim(),offset:0}); }}>
        <FormField label={m.queueSearch}>{id=><TextInput id={id} type="search" maxLength={32} pattern="[A-Za-z0-9 \-]*" title={m.queueSearch} placeholder="RS-… / AS-…" value={search} onChange={e=>updateView({search:e.target.value})}/>}</FormField>
        <FormField label={m.queueDue}>{id=><Select id={id} value={filter.due} onChange={e=>setFilter({...filter,due:e.target.value as QueueQuery['due'],offset:0})}>{queueDueFilters.map(d=><option value={d} key={d}>{labels[d]}</option>)}</Select>}</FormField>
        <FormField label={m.workflow}>{id=><Select id={id} value={filter.state} onChange={e=>setFilter({...filter,state:e.target.value as QueueQuery['state'],offset:0})}><option value="all">{m.filterAll}</option><option value="waiting">{m.queueWaiting}</option><option value="assigned">{m.queueAssigned}</option><option value="review-stop">{m.reviewFilter}</option></Select>}</FormField>
        <Button type="submit" variant="secondary">{m.queueFind}</Button>
      </form>
      {!page ? (error ? <ErrorState title={m.queueError} description={m.queueTry} action={<Button onClick={reload}>{m.retry}</Button>}/> : <LoadingState title={m.stateLoading} description={m.queueLoading}/>) :
       !page.lots.length ? <EmptyState title={filtered ? m.queueNoMatches : m.queueEmpty} description={filtered ? m.queueFilterHelp : m.queueEmptyHelp} action={filtered && <Button variant="secondary" onClick={reset}>{m.queueReset}</Button>}/> :
       <MotionRegion intent="panel"><div className="queue-meta" role="status"><h2>{m.queueLots} · {formatNumber(page.total,locale)}</h2>
         <span>{m.queueSort}</span></div><ol className="queue-list" aria-busy={refreshing} inert={refreshing}>{page.lots.map(lot=><Lot key={lot.id} materials={page.materials??[]} places={page.dryingPlaces??[]} lot={lot} today={page.today} observedAt={page.observedAt}/>)}</ol>
         {page.total > page.limit && <div className="customer-pagination"><Button variant="secondary" disabled={page.offset===0} onClick={()=>setFilter({...filter,offset:Math.max(0,page.offset-page.limit)})}>{m.customerPreviousPage}</Button>
           <span>{m.customerPage} {formatNumber(Math.floor(page.offset/page.limit)+1,locale)} / {formatNumber(Math.ceil(page.total/page.limit),locale)}</span>
           <Button variant="secondary" disabled={page.offset+page.limit>=page.total} onClick={()=>setFilter({...filter,offset:page.offset+page.limit})}>{m.customerNextPage}</Button></div>}</MotionRegion>}
    </section></>;
}
