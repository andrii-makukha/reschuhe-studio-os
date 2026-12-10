"use client";
import { peekRestoredDraft, useConsumedDraft, useDraftSource } from '@/staff-access/draft-parking';
import { shelfDescription } from './reception-shelves';
import Link from 'next/link';
import { AftercarePanel, VisitLink } from './aftercare-panel';
import { createElement, useRef, useState } from 'react';
import '../motion/rolling-readout.js';
import { Badge, Button, Checkbox, Dialog, FormField, TextInput } from '@/components/ui/controls';
import { useLocalization } from '@/localization/localization-provider';
import { formatDate, formatPairQuantity, formatPieceQuantity } from '@/localization/formatting';
import { useResponsibility } from '@/processing/responsibility-provider';
import { useStaffAccess } from '@/staff-access/access-provider';
import { validTag, pickupCounts, type PickupLot, type PickupOrder } from './pickup-contract';
import { usePickupRead } from './use-pickup-read';
import { PlaceDialog, ShelfDirectory } from './shelf-controls';
import { StockLabel, type StockLabelData } from './stock-label';
import './pickup.css';
import { useNavigationFocus } from '@/components/navigation/use-navigation-focus';

function IssueDialog({order,lot,close,customerName}:{order:PickupOrder;lot:PickupLot;close:()=>void;customerName?:string}){
  const {messages:m,locale}=useLocalization(),{send,feedback}=useResponsibility();
  const [recipient,setRecipient]=useState(''),[verified,setVerified]=useState(false);
  const format=lot.unit==='pair'?formatPairQuantity:formatPieceQuantity;
  const remaining=pickupCounts(order.lots,lot.unit).remaining-lot.quantity;
  return <Dialog open onClose={close} title={m.puIssue} closeLabel={m.close}>
    <p className="pu-dialog-count">{format(lot.quantity,locale)}</p>
    <p>{order.number} · <strong>{lot.tag}</strong>{lot.asset&&' · '+lot.asset}</p>
    <p>{m.puAfter} · {format(remaining,locale)}</p>
    <form className="pu-dialog-form" onSubmit={e=>{
      e.preventDefault();if(!verified||!recipient.trim())return;
      void send({action:'pickup-issue',commandId:crypto.randomUUID(),orderId:order.orderId,tag:lot.tag,expectedVersion:lot.placementVersion,
        qualityVersion:lot.qualityVersion,recipient:recipient.trim(),verified:true});close();
    }}>
      {customerName&&customerName.length<=120&&<Button variant="secondary" onClick={()=>{setRecipient(customerName);setVerified(false);}}>{locale==='ru'?'Забирает сам клиент':'Abholung durch den Kunden'} · {customerName}</Button>}
      <FormField label={m.puRecipient}>{id=><TextInput id={id} autoComplete="off" required maxLength={120} value={recipient} onChange={e=>{setRecipient(e.target.value);setVerified(false);}}/>}</FormField>
      <Checkbox required label={m.puVerified} checked={verified} onChange={e=>setVerified(e.target.checked)}/>
      <Button type="submit" disabled={!recipient.trim()||!verified||feedback==='pending'||feedback==='unknown'}>{m.puConfirm}</Button>
    </form>
  </Dialog>;
}

function PickupFeedback({orderId}:{orderId?:string}){
  const {messages:m}=useLocalization();
  const {pickupIntent,pickupReceipt,feedback,retry}=useResponsibility();
  if(!pickupIntent||!feedback)return null;
  const elsewhere=orderId&&pickupIntent.orderId&&pickupIntent.orderId!==orderId;
  if(elsewhere&&feedback!=='unknown')return null;
  const confirmed=pickupReceipt?({'pickup-issue':m.puIssueNumber,'pickup-place':m.puPlaced,'pickup-new-location':m.puShelfCreated,
    'aftercare-visit':m.acVisitSaved,'aftercare-claim':m.acClaimSaved,'aftercare-close':m.acResolved})[pickupReceipt.action]:'';
  const errors={alreadyIssued:m.puAlready,notReady:m.puNotReady,retired:m.puRetired,shelf:m.puShelfMissing,wrongOrder:m.puWrongOrder,
    activeVisit:m.acBusy,archived:m.acArchived,notIssued:m.acNotIssued,claimClosed:m.acAlreadyClosed,expired:m.qExpired,clockConflict:m.workClockConflict,invalid:m.qInvalid,conflict:m.qConflict};
  const text=feedback==='done'&&pickupReceipt?confirmed+' · '+pickupReceipt.code:feedback==='pending'?m.qSaving:
    feedback==='unknown'?m.qUnknown:errors[feedback as keyof typeof errors]??m.queueTry;
  return <div className="inline-notice pu-feedback" role="status">{text}
    {feedback==='done'&&pickupReceipt?.visit&&<p><VisitLink visit={pickupReceipt.visit} label={m.acOpenVisit}/> · {pickupReceipt.visit.tag}</p>}
    {feedback==='unknown'&&<>{'tag' in pickupIntent&&' · '+pickupIntent.tag} <Button variant="secondary" onClick={()=>void retry()}>{m.retry}</Button></>}
  </div>;
}

function StockCounts({order}:{order:PickupOrder}){
  const {messages:m,locale}=useLocalization();
  return <div className="pu-counts" data-testid="pickup-counts">
    {(['pair','piece'] as const).map(unit=>{
      const n=pickupCounts(order.lots,unit);
      const format=unit==='pair'?formatPairQuantity:formatPieceQuantity;
      return n.total>0&&<div key={unit}><span>{m.puIssued} <b>{createElement('rs-readout',{lang:locale,'exact-on-open':''},format(n.issued,locale))}</b></span>
        <span>{m.puInStudio} <b>{createElement('rs-readout',{lang:locale,'exact-on-open':''},format(n.remaining,locale))}</b></span>
        <div className="pu-track" aria-hidden="true"><i style={{transform:'scaleX('+n.issued/n.total+')'}}/></div></div>;
    })}
  </div>;
}

interface Scan {tag:string;nonce:number}
type Editor = {kind:'place'|'issue';lot:PickupLot;order:PickupOrder} | {kind:'label';label:StockLabelData};

function restoredPickup(value:unknown):{input:string;tag:string|null}|null{
  if(!value||typeof value!=='object')return null;
  const {input,tag}=value as {input?:unknown;tag?:unknown};
  return typeof input==='string'&&input.length<=80?{input,tag:typeof tag==='string'&&validTag(tag)?tag:null}:null;
}

export function PickupDesk({orderId,customerName}:{orderId?:string;customerName?:string}){
  const {messages:m,locale}=useLocalization(),{hasPermission}=useStaffAccess();
  const {feedback,clear}=useResponsibility();
  // F78: the tag being handed out survives the lock for the same employee (standalone desk only).
  const [parked]=useState(()=>orderId?null:restoredPickup(peekRestoredDraft('pickup')));
  const [input,setInput]=useState(parked?.input??''),[scan,setScan]=useState<Scan|null>(parked?.tag?{tag:parked.tag,nonce:1}:null),[invalid,setInvalid]=useState(false);
  useConsumedDraft('pickup');
  useDraftSource('pickup',()=>!orderId&&(input.trim()||scan)?{input,tag:scan?.tag??null}:null);
  const [editor,setEditor]=useState<Editor|null>(null),[showTag,setShowTag]=useState<string|null>(null);
  const scanner=useRef<HTMLFormElement>(null),scanNumber=useRef(0);
  function returnToScanner(){setEditor(null);requestAnimationFrame(()=>{const field=scanner.current?.querySelector('input');field?.focus();field?.select();});}
  const allowed=hasPermission('pickup:read');
  // F58: the menu item "Pickup" opens /orders#pickup; the standalone desk then focuses its tag field.
  useNavigationFocus('pickup',scanner,!orderId&&allowed);
  const query:Record<string,string>|null=scan?{action:'pickup-scan',tag:scan.tag}:orderId?{action:'pickup-order'}:null;
  if(query&&orderId)query.orderId=orderId;
  const result=usePickupRead<PickupOrder>(allowed?query:null,{nonce:scan?.nonce,poll:true});
  const lookup=usePickupRead<{orderId:string;number:string}>(allowed&&scan&&result.error==='WRONG_ORDER'
    ?{action:'pickup-locate',tag:scan.tag}:null,{nonce:scan?.nonce});
  if(!allowed)return null;
  const order=result.value,locked=feedback==='unknown'||feedback==='pending';
  const selected=order?.lots.find(lot=>lot.tag===scan?.tag);
  const alert=invalid||result.error==='INVALID_TAG'?m.puBadTag:result.error==='WRONG_ORDER'?m.puWrongOrder:
    result.error==='NOT_AVAILABLE'?m.puMissing:result.error?m.queueTry:null;
  const print=(label:StockLabelData)=>setEditor({kind:'label',label});
  return <section className="panel pu-desk" data-testid="pickup-desk" id={orderId?undefined:'pickup'}>
    <header className="pu-head"><h2>{m.puTitle}</h2>{order&&(orderId?<strong className="technical-id">{order.number}</strong>:
      <Link className="record-link technical-id" href={'/orders/'+order.orderId}>{order.number}</Link>)}</header>
    <form ref={scanner} className="pu-scan" onSubmit={event=>{
      event.preventDefault();clear();const tag=input.trim().toUpperCase();const valid=validTag(tag);setInvalid(!valid);
      const field=event.currentTarget.querySelector('input');field?.focus();field?.select();
      setShowTag(null);setScan(valid?{tag,nonce:++scanNumber.current}:null);setEditor(null);
    }}>
      <FormField label={m.puScanLabel} help={m.puLookupHelp}>{(id,hint)=><TextInput id={id} aria-describedby={hint} aria-invalid={invalid} placeholder="T-······-··"
        autoComplete="off" spellCheck={false} maxLength={32} value={input} onFocus={e=>e.target.select()}
        onChange={e=>{setInput(e.target.value);setShowTag(null);setScan(null);setInvalid(false);setEditor(null);}}/>}</FormField>
      <Button type="submit" variant="secondary" disabled={!input.trim()}>{m.puFind}</Button>
    </form>
    {alert&&<p role="alert" className="field-error">{alert} {lookup.value&&<Link className="record-link" href={'/orders/'+lookup.value.orderId}>{m.acSource} · {lookup.value.number}</Link>}</p>}
    {query&&!order&&!alert&&<p role="status">{m.stateLoading}</p>}
    <PickupFeedback orderId={order?.orderId??orderId}/>
    {order&&<><StockCounts order={order}/>
      {order.replacements.length>0&&<p role="status" className="inline-notice">{m.puRetired} {order.replacements.join(' · ')}</p>}
      {selected?.issued&&<p role="status" className="inline-notice">{m.puAlready} {selected.tag} · {selected.issued.code}</p>}
      <ul className="pu-lots">{[...order.lots].sort((a,b)=>Number(!!a.issued)-Number(!!b.issued)).map(lot=>{
        const quantity=(lot.unit==='pair'?formatPairQuantity:formatPieceQuantity)(lot.quantity,locale);
        const isSelected=selected?.tag===lot.tag;
        const showAftercare=(showTag??scan?.tag)===lot.tag;
        return <li key={lot.tag} data-pickup-tag={lot.tag} data-issued={!!lot.issued} data-selected={isSelected}>
          <div className="pu-lot-head"><b>{quantity}</b><Badge tone={lot.issued?'neutral':lot.ready?'success':'info'}>{lot.issued?m.puIssued:lot.ready?m.qcReady:m.puInStudio}</Badge></div>
          <p className="pu-identity"><strong>{lot.tag}</strong>{' · '+(lot.asset??lot.category)} · {m.queuePosition} {lot.position}{lot.part?'.'+lot.part:''}</p>
          {lot.origin&&<p className="ac-visit"><VisitLink visit={lot.origin} label={m.acOrigin}/> · {lot.origin.tag} · {lot.origin.handover}{lot.origin.claim&&' · '+lot.origin.claim}</p>}
          <p className="pu-location"><span>{lot.issued?m.puCurrentShelf:m.puLocation}</span><strong>{lot.shelf?shelfDescription(lot.shelf,m):m.puNoPlace}</strong></p>
          {lot.issued?<details className="pu-issued"><summary>{m.puHistory} · {lot.issued.code}</summary>
            <p>{formatDate(lot.issued.at,locale,{dateStyle:'short',timeStyle:'short'})} · {m.puRecipient}: {lot.issued.recipient} · {m.puEmployee}: {lot.issued.employee}</p></details>:
          <div className="pu-actions">
            <Button variant="ghost" onClick={()=>print({code:lot.tag,title:m.puTag,detail:[order.number,quantity,lot.asset].filter(Boolean).join(' · ')})}>{m.puPrintTag}</Button>
            {hasPermission('pickup:place')&&<Button variant="secondary" disabled={locked} onClick={()=>{clear();setEditor({kind:'place',lot,order});}}>{lot.shelf?m.puMove:m.puPlace}</Button>}
            {isSelected&&lot.ready&&hasPermission('pickup:issue')&&<Button disabled={locked} onClick={()=>{clear();setEditor({kind:'issue',lot,order});}}>{m.puIssue}</Button>}
          </div>}
          {lot.issued&&<><Button variant="ghost" aria-expanded={showAftercare} onClick={()=>setShowTag(showAftercare?'':lot.tag)}>{m.acHistory}</Button>
            {showAftercare&&<AftercarePanel key={lot.tag} order={order} lot={lot}/>}</>}
          {isSelected&&!lot.issued&&!lot.ready&&<p role="status" className="field-help">{m.puNotReady}</p>}
          {!scan&&!lot.issued&&lot.ready&&<p className="field-help">{m.puInspect}</p>}
        </li>;
      })}</ul></>}
    <ShelfDirectory print={print}/>
    {editor?.kind==='place'&&<PlaceDialog lot={editor.lot} orderId={editor.order.orderId} number={editor.order.number} close={()=>setEditor(null)}/>}
    {editor?.kind==='issue'&&<IssueDialog order={editor.order} customerName={orderId===editor.order.orderId?customerName:undefined} lot={editor.lot} close={returnToScanner}/>}
    {editor?.kind==='label'&&<StockLabel label={editor.label} close={()=>setEditor(null)}/>}
  </section>;
}
