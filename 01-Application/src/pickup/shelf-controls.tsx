"use client";
import { useState } from 'react';
import { Button, Dialog, FormField, TextInput } from '@/components/ui/controls';
import { useLocalization } from '@/localization/localization-provider';
import { useStaffAccess } from '@/staff-access/access-provider';
import { useResponsibility } from '@/processing/responsibility-provider';
import { usePickupRead } from './use-pickup-read';
import { ShelfSelector } from './shelf-selector';
import { validShelfChoice, shelfDescription, shelfZones, zoneOf } from './reception-shelves';
import type { PickupLot, Shelf } from './pickup-contract';
import type { StockLabelData } from './stock-label';

export function ShelfDirectory({print}:{print:(label:StockLabelData)=>void}) {
  const {messages:m}=useLocalization();
  const {hasPermission}=useStaffAccess();
  const {send,feedback}=useResponsibility();
  const [open,setOpen]=useState(false),[name,setName]=useState(''),[query,setQuery]=useState('');
  const shelves=usePickupRead<Shelf[]>(open?{action:'pickup-locations',query}:null,{delay:100});
  return <details className="pu-directory" onToggle={e=>{if(e.target===e.currentTarget)setOpen(e.currentTarget.open);}}>
    <summary>{m.puShelves}</summary>
    {open&&<><FormField label={m.puShelfLookup}>{id=><TextInput id={id} maxLength={80} value={query} onChange={e=>setQuery(e.target.value)}/>}</FormField>
      {shelves.error?<p role="alert">{m.queueTry}</p>:!shelves.value?<p>{m.stateLoading}</p>:shelves.value.length
        ? <>{[...shelfZones.map(zone=>({zone,items:shelves.value!.filter(s=>zoneOf(s.name)===zone)})),
              {zone:null,items:shelves.value.filter(s=>!zoneOf(s.name))}].map(({zone,items})=>{
            if(!items.length)return null;
            const list=<ul>{items.map(s=><li key={s.code}><span>{zone?s.name:shelfDescription(s,m)}</span>
              <Button variant="ghost" aria-label={m.puShelfLabel+' '+(zone?s.name:s.code)} onClick={()=>print({
                code:zone?s.name!:s.code,title:m.puShelfLabel,detail:zone?m[zone.location]:s.name??''
              })}>{m.puShelfLabel}</Button></li>)}</ul>;
            return zone?<details key={zone.id} open={query.trim()?true:undefined}><summary>{m[zone.label]} · {m[zone.location]} ({items.length})</summary>{list}</details>:<div key="other">{list}</div>;
          })}</>:<p>{m.puNoShelves}</p>}
      {(shelves.value?.length??0)>=50&&<p>{m.puShelfMore}</p>}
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
  const code=input.trim().toUpperCase();
  const shelves=usePickupRead<Shelf[]>({action:'pickup-locations',query:input.trim()},{delay:90});
  const unchanged=!!lot.shelf && (lot.shelf.code===code || (zoneOf(lot.shelf.name) && lot.shelf.name===code));
  return <Dialog open onClose={close} title={lot.shelf?m.puMove:m.puPlace} closeLabel={m.close}>
    <p><strong>{lot.tag}</strong> · {number}</p>
    <form className="pu-dialog-form" onSubmit={event=>{
      event.preventDefault();
      if(!validShelfChoice(code)||!!unchanged)return;
      void send({action:'pickup-place',commandId:crypto.randomUUID(),orderId,tag:lot.tag,expectedVersion:lot.placementVersion,shelf:code});close();
    }}>
      <ShelfSelector label={m.puLocation} value={input} onChange={setInput} shelves={shelves.value}/>
      <p className="field-help">{m.puPlaceNote}</p>
      {shelves.error&&<p role="alert">{m.queueTry}</p>}
      <Button type="submit" disabled={!validShelfChoice(code)||!!unchanged||feedback==='pending'||feedback==='unknown'}>{m.qConfirm}</Button>
    </form>
  </Dialog>;
}
