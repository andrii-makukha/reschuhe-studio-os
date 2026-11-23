"use client";
import {useState} from 'react';
import {Button,FormField,Select,TextInput} from '@/components/ui/controls';
import {useLocalization} from '@/localization/localization-provider';
import {formatDate} from '@/localization/formatting';
import {berlinDate} from '@/shifts/berlin-calendar';
import type {CapacityChange,CapacitySettings as Settings} from './capacity-contract';
import {usePricingQuery} from './use-pricing-query';
import {usePricingWorkspace} from './pricing-workspace-provider';

export function CapacitySettings(){
 const {messages:m,locale}=useLocalization(),api=usePricingWorkspace();
 const [open,setOpen]=useState(false),[selected,setSelected]=useState(''),[minutes,setMinutes]=useState('');
 const [worker,setWorker]=useState(''),[date,setDate]=useState(()=>berlinDate(Date.now())),[start,setStart]=useState(''),[end,setEnd]=useState('');
 const [saving,setSaving]=useState(false),[notice,setNotice]=useState('');
 const {data,error}=usePricingQuery<Settings>('capacity-settings',{},0,open);
 const selectedRule=data?.services.find(s=>s.id+'/'+s.unit===selected);
 const ready=!!data&&!saving&&api.ready;
 const stamp=(at:number)=>formatDate(at,locale,{dateStyle:'short',timeStyle:'short'});
 async function save(change:CapacityChange){
  if(!ready)return;setSaving(true);setNotice('');
  try{await api.request('save-capacity',change);api.refresh();setNotice(m.capacitySaved);}
  catch{setNotice(m.capacitySetupError);api.refresh();}
  finally{setSaving(false);}
 }
 return <section className="panel"><details onToggle={e=>setOpen(e.currentTarget.open)}>
  <summary>{m.capacitySettings}</summary><p className="field-help">{m.capacitySetupHelp}</p>
  {error&&<Button onClick={api.refresh}>{m.retry}</Button>}
  {data&&<>
   <h3>{m.capacityStandards}</h3>
   <form className="customer-editor-form" onSubmit={e=>{e.preventDefault();if(selectedRule)void save({action:'norm',serviceId:selectedRule.id,unit:selectedRule.unit,minutes:Number(minutes),previous:selectedRule.minutes});}}>
    <FormField label={m.pricingService}>{id=><Select id={id} required value={selected} onChange={e=>{
     const key=e.target.value;setSelected(key);const row=data.services.find(s=>s.id+'/'+s.unit===key);setMinutes(row?.minutes?.toString()??'');
    }}><option value="">{m.capacitySelect}</option>{data.services.map(s=><option key={s.id+'/'+s.unit} value={s.id+'/'+s.unit}>{locale==='de'?s.nameDe:s.nameRu} · {s.unit==='pair'?m.orderPair:m.orderPiece}{s.minutes===null?'':' · '+s.minutes+' '+m.capacityMin}</option>)}</Select>}</FormField>
    <FormField label={m.capacityPerUnit}>{id=><TextInput id={id} type="number" min="1" max="1440" required value={minutes} onChange={e=>setMinutes(e.target.value)}/>}</FormField>
    <Button type="submit" disabled={!ready||!selectedRule}>{m.capacitySaveNorm}</Button>
   </form>
   <h3>{m.capacityWindows}</h3><p className="field-help">{m.capacityWindowHelp}</p>
   <form className="customer-editor-form" onSubmit={e=>{e.preventDefault();void save({action:'window',id:crypto.randomUUID(),workerId:worker,start:date+'T'+start,end:date+'T'+end});}}>
    <FormField label={m.capacityWorker}>{id=><Select id={id} required value={worker} onChange={e=>setWorker(e.target.value)}><option value="">{m.capacitySelect}</option>{data.workers.map(w=><option value={w.id} key={w.id}>{w.name}</option>)}</Select>}</FormField>
    <FormField label={m.capacityDay}>{id=><TextInput id={id} type="date" required value={date} onChange={e=>setDate(e.target.value)}/>}</FormField>
    <div className="customer-form-pair">{([[m.capacityStart,start,setStart],[m.capacityEnd,end,setEnd]] as const).map(([label,value,change])=><FormField key={label} label={label}>{id=><TextInput id={id} type="time" required value={value} onChange={e=>change(e.target.value)}/>}</FormField>)}</div>
    <Button type="submit" disabled={!ready||!worker||!date||!start||end<=start}>{m.capacityPublish}</Button>
   </form>
   <ul>{data.windows.map(w=><li key={w.id}>{w.name} · {stamp(w.starts)} – {stamp(w.ends)} · {m.capacityReserved} {w.reserved} {m.capacityMin}{' '}
    {w.closed?m.capacityClosed:<Button variant="ghost" disabled={!ready} onClick={()=>void save({action:'close',id:w.id})}>{m.capacityClose}</Button>}</li>)}</ul>
  </>}{notice&&<p role="status">{notice}</p>}
 </details></section>;
}
