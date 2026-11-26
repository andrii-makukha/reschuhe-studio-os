"use client";
import {useState} from 'react';
import {Button,FormField,Select,TextInput} from '@/components/ui/controls';
import {useLocalization} from '@/localization/localization-provider';
import {formatPairQuantity} from '@/localization/formatting';
import {useStaffAccess} from '@/staff-access/access-provider';
import {sheetDuration} from '@/shifts/timesheet-contract';
import type {DryingPlace,QueueLot} from './queue-contract';
import {useResponsibility} from './responsibility-provider';

export function DryingPlaces({places,expanded=false}:{places:DryingPlace[];expanded?:boolean}) {
  const {messages:m,locale}=useLocalization(),{hasPermission}=useStaffAccess();
  const {send,feedback}=useResponsibility(),[name,setName]=useState(''),[capacity,setCapacity]=useState('');
  return <details className="panel dry-places" open={expanded}><summary>{m.dryPlaces} · {places.filter(p=>!p.busy&&!p.outOfOrder).length} / {places.length}</summary>
    {places.length?<ul>{places.map(p=><li key={p.id}>
      <strong>{p.name}</strong> · {formatPairQuantity(p.capacity,locale)}
      {p.outOfOrder&&<> · <strong className="equipment-warning">{locale==='ru'?'На ремонте':'Außer Betrieb'}</strong></>}
      {p.busy?' · '+m.dryOccupied+' · '+formatPairQuantity(p.loaded??0,locale):!p.outOfOrder?' · '+m.dryFree:''}
    </li>)}</ul>:<p>{m.dryEmpty}</p>}
    {hasPermission('processing:assign')&&<form className="table-toolbar" onSubmit={e=>{
      e.preventDefault();void send({action:'dry-place-create',commandId:crypto.randomUUID(),name:name.trim(),capacity:Number(capacity)});
    }}>
      <FormField label={m.dryName}>{id=><TextInput id={id} required maxLength={60} value={name} onChange={e=>setName(e.target.value)}/>}</FormField>
      <FormField label={m.dryCapacity}>{id=><TextInput id={id} required type="number" min={1} max={10000} step={1} value={capacity} onChange={e=>setCapacity(e.target.value)}/>}</FormField>
      <Button type="submit" variant="secondary" disabled={!name.trim()||!capacity||feedback==='pending'||feedback==='unknown'}>{m.dryAdd}</Button>
    </form>}
  </details>;
}
export function LotDrying({lot,places,now}:{lot:QueueLot;places:DryingPlace[];now:number}) {
  const {messages:m,locale}=useLocalization(),{hasPermission}=useStaffAccess(),{send,feedback}=useResponsibility();
  const [choice,choose]=useState('');
  const last=lot.drying,active=last?.ended===null;
  const eligible=places.filter(p=>!p.outOfOrder && !p.busy && p.capacity>=lot.quantity);
  const selected=eligible.find(p=>p.id===choice)?.id ?? (eligible.length===1?eligible[0]?.id:'');
  const busy=feedback==='pending'||feedback==='unknown';
  const available=lot.mine && lot.unit==='pair' && ['working','rework'].includes(lot.quality.stage) && (!lot.review||lot.review.kind==='release');
  const manual=Object.values(lot.treatments).some(t=>t.state==='running');
  if(!available && !last)return null;
  function record(action:'dry-start'|'dry-end',placeId:string) {
    void send({action,placeId,commandId:crypto.randomUUID(),lotId:lot.id,assignmentVersion:lot.version,expectedVersion:last?.version??0});
  }
  return <section className="dry-lot" aria-label={m.dryTitle}>
    {last&&<p><strong>{active?m.dryOccupied:m.dryFinished} · {last.name}</strong> · {sheetDuration(Math.max(0,(last.ended??now)-last.started),false)}</p>}
    {active&&places.some(p=>p.id===last.placeId&&p.outOfOrder)&&<p className="equipment-warning">{locale==='ru'?'Оборудование на ремонте. Снимите партию, когда перенесёте её.':'Gerät außer Betrieb. Die Partie nach der Entnahme ausbuchen.'}</p>}
    {active?(lot.mine||hasPermission('processing:assign'))&&<Button variant="secondary" disabled={busy} onClick={()=>record('dry-end',last.placeId)}>{m.dryEnd}</Button>:
      available&&<details><summary>{m.dryStart}</summary>
        {manual?<p>{m.dryPause}</p>:!eligible.length?<p>{places.length>0&&places.every(p=>p.capacity<lot.quantity)?
          (locale==='ru'?'Партия превышает вместимость. Максимум на одно место':'Partie zu groß. Maximale Kapazität pro Platz')+' · '+formatPairQuantity(Math.max(...places.map(p=>p.capacity)),locale):m.dryUnavailable}</p>:<div className="table-toolbar">
          <FormField label={m.drySelect}>{id=><Select id={id} value={selected??''} onChange={e=>choose(e.target.value)}>
            <option value="">{m.qSelect}</option>{eligible.map(p=><option key={p.id} value={p.id}>{p.name} · {formatPairQuantity(p.capacity,locale)}</option>)}
          </Select>}</FormField>
          <Button disabled={busy||!selected} onClick={()=>{if(selected)record('dry-start',selected);}}>{m.dryStart}</Button>
        </div>}
      </details>}
  </section>;
}
