"use client";
import {useEffect,useState,type ReactNode} from 'react';
import {Badge,Button,Dialog,FormField,Select,TextInput} from '@/components/ui/controls';
import {formatDate,formatPairQuantity} from '@/localization/formatting';
import {useLocalization} from '@/localization/localization-provider';
import {useResponsibility} from '@/processing/responsibility-provider';
import type {DryingPlace} from '@/processing/queue-contract';
import {sheetDuration} from '@/shifts/timesheet-contract';
import {useStaffAccess} from '@/staff-access/access-provider';
import {equipmentKinds,type EquipmentIncident,type EquipmentItem,type EquipmentList,type RegisterableKind} from './equipment';

const labels={
  de:{brush:'Bürste',textile:'Mehrwegtextil',tool:'Werkzeug',machine:'Gerät',dryer:'Trockenplatz',
    newItem:'Inventar anlegen',kind:'Typ',name:'Bezeichnung oder Inventarnummer',replace:'Geplanter Austausch',add:'Inventar speichern',
    working:'Betriebsbereit',fault:'Außer Betrieb',report:'Störung melden',saveFault:'Meldung speichern',repair:'Reparatur abschließen',problem:'Was ist defekt?',solution:'Was wurde repariert oder geprüft?',
    lead:'Verantwortlich',me:'Ich übernehme',history:'Störungen und Reparaturen',empty:'Bisher keine Störung gemeldet.',by:'Gemeldet von',fixedBy:'Freigegeben von',
    duration:'Ausfallzeit',since:'Seit',next:'Ältere Einträge',first:'Neueste Einträge',loaded:'Im Gerät',close:'Schließen'},
  ru:{brush:'Щётка',textile:'Многоразовый текстиль',tool:'Инструмент',machine:'Аппарат',dryer:'Место сушки',
    newItem:'Добавить инвентарь',kind:'Тип',name:'Название или инвентарный номер',replace:'Плановая замена',add:'Сохранить карточку',
    working:'Исправно',fault:'На ремонте',report:'Сообщить о поломке',saveFault:'Зарегистрировать поломку',repair:'Завершить ремонт',problem:'Что сломалось?',solution:'Что отремонтировали или проверили?',
    lead:'Ответственный',me:'Беру на себя',history:'Поломки и ремонты',empty:'Поломок пока не зарегистрировано.',by:'Сообщил',fixedBy:'Вернул в работу',
    duration:'Время простоя',since:'С',next:'Более ранние записи',first:'К последним записям',loaded:'В шкафу',close:'Закрыть'}
};
function Registration(){
  const {locale}=useLocalization(),m=labels[locale],{send,feedback}=useResponsibility();
  const [kind,setKind]=useState<RegisterableKind>('brush'),[name,setName]=useState(''),[date,setDate]=useState('');
  return <details className="inventory-custom"><summary>{m.newItem}</summary>
    <form className="inventory-form" onSubmit={e=>{e.preventDefault();void send({action:'equipment-create',commandId:crypto.randomUUID(),name,kind,replaceOn:date||null});}}>
      <FormField label={m.kind}>{id=><Select id={id} value={kind} onChange={e=>setKind(e.target.value as RegisterableKind)}>
        {equipmentKinds.map(k=><option key={k} value={k}>{m[k]}</option>)}</Select>}</FormField>
      <FormField label={m.name}>{id=><TextInput id={id} required maxLength={80} value={name} onChange={e=>setName(e.target.value)}/>}</FormField>
      <FormField label={m.replace}>{id=><TextInput id={id} type="date" value={date} onChange={e=>setDate(e.target.value)}/>}</FormField>
      <Button type="submit" disabled={!name.trim()||feedback==='pending'||feedback==='unknown'}>{m.add}</Button>
    </form>
  </details>;
}
function EquipmentForm({item,assignees,manage}:{item:EquipmentItem;assignees:EquipmentList['assignees'];manage:boolean}){
  const {locale}=useLocalization(),m=labels[locale],{send,feedback}=useResponsibility(),{session}=useStaffAccess();
  const [note,setNote]=useState(''),[lead,setLead]=useState('');
  const broken=item.since!==null;
  if(broken&&!manage)return null;
  const form=<form className="inventory-form" onSubmit={e=>{
    e.preventDefault();
    const fields={itemId:item.id,commandId:crypto.randomUUID(),expectedVersion:item.version,note};
    void send(broken?{...fields,action:'equipment-repair'}:{...fields,action:'equipment-fault',responsibleId:lead||null});
  }}>
    <FormField label={broken?m.solution:m.problem}>{id=><TextInput id={id} required maxLength={400} value={note} onChange={e=>setNote(e.target.value)}/>}</FormField>
    {!broken&&<FormField label={m.lead}>{id=><Select id={id} value={lead} onChange={e=>setLead(e.target.value)}>
      <option value="">{m.me}</option>{assignees.filter(p=>p.id!==session?.employee.id).map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</Select>}</FormField>}
    <Button type="submit" disabled={!note.trim()||feedback==='pending'||feedback==='unknown'}>{broken?m.repair:m.saveFault}</Button>
  </form>;
  return broken?form:<details><summary>{m.report}</summary>{form}</details>;
}
type HistoryPage={items:EquipmentIncident[];next:number|null};
function IncidentHistory({item}:{item:EquipmentItem}){
  const {locale,messages}=useLocalization(),m=labels[locale],{read}=useResponsibility();
  const [before,setBefore]=useState<number|null>(null),[retry,setRetry]=useState(0);
  const [result,setResult]=useState<{cursor:number|null;page:HistoryPage|null}|null>(null);
  useEffect(()=>{
    const ctrl=new AbortController();
    void read<HistoryPage>({action:'equipment-history',itemId:item.id,...(before?{before}:{})},ctrl.signal)
      .then(page=>{if(!ctrl.signal.aborted)setResult({cursor:before,page});})
      .catch(()=>{if(!ctrl.signal.aborted)setResult({cursor:before,page:null});});
    return ()=>ctrl.abort();
  },[item.id,item.version,before,retry,read]);
  const when=(at:number)=>formatDate(at,locale,{dateStyle:'short',timeStyle:'medium'});
  return <section className="equipment-history"><h3>{m.history}</h3>
    {!result||result.cursor!==before?<p role="status">{messages.stateLoading}</p>:!result.page?<Button onClick={()=>setRetry(r=>r+1)}>{messages.retry}</Button>:<>
      {result.page.items.length?<ol>{result.page.items.map(entry=><li key={entry.version}>
        <strong>{entry.reason}</strong><span>{when(entry.started)} · {m.by} · {entry.reporter}</span><span>{m.lead} · {entry.responsible}</span>
        {entry.ended===null?<Badge tone="warning">{m.fault}</Badge>:<>
          <strong>{entry.repair}</strong><span>{when(entry.ended)} · {m.fixedBy} · {entry.repairedBy}</span>
          <span>{m.duration} · {sheetDuration(entry.ended-entry.started,false)}</span></>}
      </li>)}</ol>:<p>{m.empty}</p>}
      {result.page.next!==null&&<Button variant="secondary" onClick={()=>setBefore(result.page!.next)}>{m.next}</Button>}
    </>}
    {before!==null&&<Button variant="ghost" onClick={()=>setBefore(null)}>{m.first}</Button>}
  </section>;
}
export function EquipmentPanel({equipment,places,notice}:{equipment:EquipmentList;places:DryingPlace[];notice:ReactNode}){
  const {locale}=useLocalization(),m=labels[locale],{hasPermission}=useStaffAccess();
  const [id,select]=useState<string|null>(null),item=equipment.items.find(i=>i.id===id);
  const manage=hasPermission('stock:manage'),place=places.find(p=>p.id===id);
  return <>
    <ul className="inventory-cards equipment-grid">{equipment.items.map(i=><li key={i.id}>
      <button className="inventory-tile equipment-tile" onClick={()=>select(i.id)}>
        <small>{m[i.kind]}</small><strong>{i.name}</strong>
        <span><Badge tone={i.since!==null?'warning':'success'}>{i.since!==null?m.fault:m.working}</Badge>
          {i.capacity!==null&&<small>{formatPairQuantity(i.capacity,locale)}</small>}</span>
      </button></li>)}</ul>
    {manage&&<Registration key={equipment.items.length}/>}
    {!item&&notice}
    <Dialog open={!!item} onClose={()=>select(null)} closeLabel={m.close} title={item?.name??''}>
      {item&&<div className="inventory-sheet equipment-sheet" key={item.id+'-'+item.version}>
        <p>{m[item.kind]} · <Badge tone={item.since!==null?'warning':'success'}>{item.since!==null?m.fault:m.working}</Badge></p>
        {place&&<p>{m.loaded} · {place.loaded??0} / {formatPairQuantity(place.capacity,locale)}</p>}
        {item.replaceOn&&<p>{m.replace} · {formatDate(Date.parse(item.replaceOn+'T12:00Z'),locale)}</p>}
        {item.since!==null&&<div className="equipment-incident"><strong>{item.reason}</strong>
          <span>{m.since} {formatDate(item.since,locale,{dateStyle:'short',timeStyle:'short'})} · {m.lead} · {item.responsible}</span><span>{m.duration} · {sheetDuration(Math.max(0,equipment.observedAt-item.since),false)}</span></div>}
        <EquipmentForm item={item} assignees={equipment.assignees} manage={manage}/>
        {notice}
        <IncidentHistory item={item}/>
      </div>}
    </Dialog>
  </>;
}
