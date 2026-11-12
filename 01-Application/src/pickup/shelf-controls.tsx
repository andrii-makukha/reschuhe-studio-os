"use client";
import { useId, useState } from 'react';
import { Button, Dialog, FormField, TextInput } from '@/components/ui/controls';
import { useLocalization } from '@/localization/localization-provider';
import { useStaffAccess } from '@/staff-access/access-provider';
import { useResponsibility } from '@/processing/responsibility-provider';
import { usePickupRead } from './use-pickup-read';
import { validShelf, type PickupLot, type Shelf } from './pickup-contract';
import type { StockLabelData } from './stock-label';

export function ShelfDirectory({print}:{print:(label:StockLabelData)=>void}) {
  const {messages:m}=useLocalization();
  const {hasPermission}=useStaffAccess();
  const {send,feedback}=useResponsibility();
  const [open,setOpen]=useState(false),[name,setName]=useState(''),[query,setQuery]=useState('');
  const shelves=usePickupRead<Shelf[]>(open?{action:'pickup-locations',query}:null,{delay:100});
  return <details className="pu-directory" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>{m.puShelves}</summary>
    {open&&<><FormField label={m.puShelfLookup}>{id=><TextInput id={id} maxLength={80} value={query} onChange={e=>setQuery(e.target.value)}/>}</FormField>
      {shelves.error?<p role="alert">{m.queueTry}</p>:!shelves.value?<p>{m.stateLoading}</p>:shelves.value.length
        ?<ul>{shelves.value.map(s=><li key={s.code}><span><b>{s.code}</b>{s.name&&' · '+s.name}</span>
          <Button variant="ghost" aria-label={m.puShelfLabel+' '+s.code} onClick={()=>print({code:s.code,title:m.puShelfLabel,detail:s.name??''})}>{m.puShelfLabel}</Button></li>)}</ul>:<p>{m.puNoShelves}</p>}
      {shelves.value?.length===50&&<p>{m.puShelfMore}</p>}
      {hasPermission('pickup:manage-locations')&&<form onSubmit={e=>{
        e.preventDefault();void send({action:'pickup-new-location',commandId:crypto.randomUUID(),name:name.trim()});setName('');setQuery('');
      }}>
        <FormField label={m.puShelfName}>{id=><TextInput id={id} placeholder={m.puShelfExample} maxLength={80} value={name} onChange={e=>setName(e.target.value)}/>}</FormField>
        <Button type="submit" variant="secondary" disabled={feedback==='pending'||feedback==='unknown'}>{m.puNewShelf}</Button>
      </form>}
    </>}
  </details>;
}

export function PlaceDialog({lot,orderId,number,close}:{lot:PickupLot;orderId:string;number:string;close:()=>void}){
  const {messages:m}=useLocalization();
  const {send,feedback}=useResponsibility();
  const [input,setInput]=useState('');
  const list=useId();
  const code=input.trim().toUpperCase();
  const shelves=usePickupRead<Shelf[]>({action:'pickup-locations',query:input.trim()},{delay:90});
  return <Dialog open onClose={close} title={lot.shelf?m.puMove:m.puPlace} closeLabel={m.close}>
    <p><strong>{lot.tag}</strong> · {number}</p>
    <form className="pu-dialog-form" onSubmit={event=>{
      event.preventDefault();
      if(!validShelf(code)||code===lot.shelf?.code)return;
      void send({action:'pickup-place',commandId:crypto.randomUUID(),orderId,tag:lot.tag,expectedVersion:lot.placementVersion,shelf:code});close();
    }}>
      <FormField label={m.puPickShelf} help={m.puPlaceNote}>{(id,hint)=><TextInput id={id} list={list} aria-describedby={hint} autoComplete="off" maxLength={80} value={input} onChange={e=>setInput(e.target.value)}/>}</FormField>
      <datalist id={list}>{shelves.value?.map(s=><option key={s.code} value={s.code}>{s.name??s.code}</option>)}</datalist>
      {shelves.error&&<p role="alert">{m.queueTry}</p>}
      <div className="pu-shelf-options">{shelves.value?.slice(0,6).map(s=><button type="button" key={s.code} aria-pressed={code===s.code}
        onClick={()=>setInput(s.code)}>{s.code}{s.name&&' · '+s.name}</button>)}</div>
      {shelves.value?.length===0&&<p>{m.puNoShelves}</p>}
      <Button type="submit" disabled={!validShelf(code)||code===lot.shelf?.code||feedback==='pending'||feedback==='unknown'}>{m.qConfirm}</Button>
    </form>
  </Dialog>;
}
