"use client";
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

function IssueDialog({order,lot,close}:{order:PickupOrder;lot:PickupLot;close:()=>void}){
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
      <FormField label={m.puRecipient}>{id=><TextInput id={id} autoComplete="off" required maxLength={120} value={recipient} onChange={e=>setRecipient(e.target.value)}/>}</FormField>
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
  const confirmed=pickupReceipt?.action==='pickup-issue'?m.puIssueNumber:pickupReceipt?.action==='pickup-place'?m.puPlaced:m.puShelfCreated;
  const errors={alreadyIssued:m.puAlready,notReady:m.puNotReady,retired:m.puRetired,shelf:m.puShelfMissing,wrongOrder:m.puWrongOrder,
    expired:m.qExpired,clockConflict:m.workClockConflict,invalid:m.qInvalid,conflict:m.qConflict};
  const text=feedback==='done'&&pickupReceipt?confirmed+' · '+pickupReceipt.code:feedback==='pending'?m.qSaving:
    feedback==='unknown'?m.qUnknown:errors[feedback as keyof typeof errors]??m.queueTry;
  return <div className="inline-notice pu-feedback" role="status">{text}
    {feedback==='unknown'&&<>{'tag' in pickupIntent&&' · '+pickupIntent.tag} <Button variant="secondary" onClick={()=>void retry()}>{m.retry}</Button></>}
  </div>;
}

function StockCounts({order}:{order:PickupOrder}){
  const {messages:m,locale}=useLocalization();
  return <div className="pu-counts" data-testid="pickup-counts">
    {(['pair','piece'] as const).map(unit=>{
      const n=pickupCounts(order.lots,unit);
      const format=unit==='pair'?formatPairQuantity:formatPieceQuantity;
      return n.total>0&&<div key={unit}><span>{m.puIssued} <b>{createElement('rs-readout',{lang:locale},format(n.issued,locale))}</b></span>
        <span>{m.puInStudio} <b>{createElement('rs-readout',{lang:locale},format(n.remaining,locale))}</b></span>
        <div className="pu-track" aria-hidden="true"><i style={{transform:'scaleX('+n.issued/n.total+')'}}/></div></div>;
    })}
  </div>;
}

interface Scan {tag:string;nonce:number}
type Editor = {kind:'place'|'issue';lot:PickupLot;order:PickupOrder} | {kind:'label';label:StockLabelData};

export function PickupDesk({orderId}:{orderId?:string}){
  const {messages:m,locale}=useLocalization(),{hasPermission}=useStaffAccess();
  const {feedback,clear}=useResponsibility();
  const [input,setInput]=useState(''),[scan,setScan]=useState<Scan|null>(null),[invalid,setInvalid]=useState(false);
  const [editor,setEditor]=useState<Editor|null>(null);
  const scanner=useRef<HTMLFormElement>(null),scanNumber=useRef(0);
  function returnToScanner(){setEditor(null);requestAnimationFrame(()=>{const field=scanner.current?.querySelector('input');field?.focus();field?.select();});}
  const allowed=hasPermission('pickup:read');
  const query:Record<string,string>|null=scan?{action:'pickup-scan',tag:scan.tag}:orderId?{action:'pickup-order'}:null;
  if(query&&orderId)query.orderId=orderId;
  const result=usePickupRead<PickupOrder>(allowed?query:null,{nonce:scan?.nonce,poll:true});
  if(!allowed)return null;
  const order=result.value,locked=feedback==='unknown'||feedback==='pending';
  const selected=order?.lots.find(lot=>lot.tag===scan?.tag);
  const alert=invalid||result.error==='INVALID_TAG'?m.puBadTag:result.error==='WRONG_ORDER'?m.puWrongOrder:
    result.error==='NOT_AVAILABLE'?m.puMissing:result.error?m.queueTry:null;
  const print=(label:StockLabelData)=>setEditor({kind:'label',label});
  return <section className="panel pu-desk" data-testid="pickup-desk">
    <header className="pu-head"><h2>{m.puTitle}</h2>{order&&<strong className="technical-id">{order.number}</strong>}</header>
    <form ref={scanner} className="pu-scan" onSubmit={event=>{
      event.preventDefault();clear();const tag=input.trim().toUpperCase();const valid=validTag(tag);setInvalid(!valid);
      const field=event.currentTarget.querySelector('input');field?.focus();field?.select();
      setScan(valid?{tag,nonce:++scanNumber.current}:null);setEditor(null);
    }}>
      <FormField label={m.puScanLabel} help={m.puLookupHelp}>{(id,hint)=><TextInput id={id} aria-describedby={hint} aria-invalid={invalid} placeholder="T-000001-95"
        autoComplete="off" spellCheck={false} maxLength={32} value={input} onFocus={e=>e.target.select()}
        onChange={e=>{setInput(e.target.value);setScan(null);setInvalid(false);setEditor(null);}}/>}</FormField>
      <Button type="submit" variant="secondary" disabled={!input.trim()}>{m.puFind}</Button>
    </form>
    {alert&&<p role="alert" className="field-error">{alert}</p>}
    {query&&!order&&!alert&&<p role="status">{m.stateLoading}</p>}
    <PickupFeedback orderId={order?.orderId??orderId}/>
    {order&&<><StockCounts order={order}/>
      {order.replacements.length>0&&<p role="status" className="inline-notice">{m.puRetired} {order.replacements.join(' · ')}</p>}
      {selected?.issued&&<p role="status" className="inline-notice">{m.puAlready} {selected.tag} · {selected.issued.code}</p>}
      <ul className="pu-lots">{[...order.lots].sort((a,b)=>Number(!!a.issued)-Number(!!b.issued)).map(lot=>{
        const quantity=(lot.unit==='pair'?formatPairQuantity:formatPieceQuantity)(lot.quantity,locale);
        const isSelected=selected?.tag===lot.tag;
        return <li key={lot.tag} data-pickup-tag={lot.tag} data-issued={!!lot.issued} data-selected={isSelected}>
          <div className="pu-lot-head"><b>{quantity}</b><Badge tone={lot.issued?'neutral':lot.ready?'success':'info'}>{lot.issued?m.puIssued:lot.ready?m.qcReady:m.puInStudio}</Badge></div>
          <p className="pu-identity"><strong>{lot.tag}</strong>{' · '+(lot.asset??lot.category)} · {m.queuePosition} {lot.position}{lot.part?'.'+lot.part:''}</p>
          <p className="pu-location"><span>{lot.issued?m.puCurrentShelf:m.puLocation}</span><strong>{lot.shelf?[lot.shelf.code,lot.shelf.name].filter(Boolean).join(' · '):m.puNoPlace}</strong></p>
          {lot.issued?<details className="pu-issued"><summary>{m.puHistory} · {lot.issued.code}</summary>
            <p>{formatDate(lot.issued.at,locale,{dateStyle:'short',timeStyle:'short'})} · {m.puRecipient}: {lot.issued.recipient} · {m.puEmployee}: {lot.issued.employee}</p></details>:
          <div className="pu-actions">
            <Button variant="ghost" onClick={()=>print({code:lot.tag,title:m.puTag,detail:[order.number,quantity,lot.asset].filter(Boolean).join(' · ')})}>{m.puPrintTag}</Button>
            {hasPermission('pickup:place')&&<Button variant="secondary" disabled={locked} onClick={()=>{clear();setEditor({kind:'place',lot,order});}}>{lot.shelf?m.puMove:m.puPlace}</Button>}
            {isSelected&&lot.ready&&hasPermission('pickup:issue')&&<Button disabled={locked} onClick={()=>{clear();setEditor({kind:'issue',lot,order});}}>{m.puIssue}</Button>}
          </div>}
          {isSelected&&!lot.issued&&!lot.ready&&<p role="status" className="field-help">{m.puNotReady}</p>}
          {!scan&&!lot.issued&&lot.ready&&<p className="field-help">{m.puInspect}</p>}
        </li>;
      })}</ul></>}
    <ShelfDirectory print={print}/>
    {editor?.kind==='place'&&<PlaceDialog lot={editor.lot} orderId={editor.order.orderId} number={editor.order.number} close={()=>setEditor(null)}/>}
    {editor?.kind==='issue'&&<IssueDialog order={editor.order} lot={editor.lot} close={returnToScanner}/>}
    {editor?.kind==='label'&&<StockLabel label={editor.label} close={()=>setEditor(null)}/>}
  </section>;
}
