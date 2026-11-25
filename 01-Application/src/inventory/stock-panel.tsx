"use client";
import {useEffect,useState} from 'react';
import {Button,FormField,Select,TextInput} from '@/components/ui/controls';
import {useStaffAccess} from '@/staff-access/access-provider';
import {useLocalization} from '@/localization/localization-provider';
import {useResponsibility} from '@/processing/responsibility-provider';
import type {QueueLot} from '@/processing/queue-contract';
import {hundredths,scarpaVapor,type Material,type StockEntry} from './materials';

const copy={
 de:{title:'Materiallager',create:'Material anlegen',source:'Produktvorlage',custom:'Eigenes Material',name:'Materialname',size:'Füllmenge je Flasche (ml)',card:'Material',receipt:'Wareneingang buchen',bottles:'Anzahl Flaschen',price:'Nettopreis je Flasche (€)',balance:'Bestand',received:'Eingang',used:'Verbrauch',use:'Materialverbrauch buchen',amount:'Gesamtverbrauch der Partie (ml)',log:'Letzte 50 Bewegungen',empty:'Noch keine Buchungen.',choose:'Material wählen',pairs:'Paar',canSize:'Füllmenge je Dose (ml)',cans:'Anzahl Dosen',canPrice:'Nettopreis je Dose (€)'},
 ru:{title:'Склад материалов',create:'Создать карточку',source:'Средство из каталога',custom:'Свой материал',name:'Название материала',size:'Объём одного флакона (мл)',card:'Материал',receipt:'Принять поставку',bottles:'Количество флаконов',price:'Цена за флакон без НДС (€)',balance:'Остаток',received:'Приход',used:'Расход',use:'Списать материал',amount:'Общий расход на партию (мл)',log:'Последние 50 движений',empty:'Движений пока нет.',choose:'Выберите материал',pairs:'пар',canSize:'Объём одного баллона (мл)',cans:'Количество баллонов',canPrice:'Цена за баллон без НДС (€)'}
};
function aerosol(code:string|null){return code==='H'||code==='D';}
function ml(amount:number,locale:string){return new Intl.NumberFormat(locale).format(amount/100)+(locale==='ru'?' мл':' ml');}
function CardSelect({cards,id,onSelect}:{cards:Material[];id:string;onSelect:(id:string)=>void}){
  const {locale}=useLocalization(),m=copy[locale];
  return <FormField label={m.card}>{field=><Select id={field} value={id} onChange={e=>onSelect(e.target.value)}>
    <option value="">{m.choose}</option>{cards.map(c=><option key={c.id} value={c.id}>{c.name} · {c.bottleMl} {locale==='ru'?'мл':'ml'}</option>)}
  </Select>}</FormField>;
}
function NewMaterial(){
  const {locale}=useLocalization(),m=copy[locale];
  const {send,feedback}=useResponsibility();
  const [name,setName]=useState(''),[preset,setPreset]=useState(''),[size,setSize]=useState('');
  return <details><summary>{m.create}</summary><form className="table-toolbar" onSubmit={e=>{
    e.preventDefault();void send({action:'material-create',commandId:crypto.randomUUID(),name,bottleMl:Number(size),productCode:preset||null});
  }}>
    <FormField label={m.source}>{field=><Select id={field} value={preset} onChange={e=>{
      setPreset(e.target.value);const product=scarpaVapor.find(item=>item[0]===e.target.value);
      setName(product?'ScarpaVapor '+product[0]+' · '+product[locale==='ru'?2:1]:'');
    }}><option value="">{m.custom}</option>{scarpaVapor.map(item=><option key={item[0]} value={item[0]}>ScarpaVapor {item[0]} · {item[locale==='ru'?2:1]}</option>)}</Select>}</FormField>
    <FormField label={m.name}>{id=><TextInput id={id} required maxLength={120} value={name} onChange={e=>setName(e.target.value)}/>}</FormField>
    <FormField label={aerosol(preset)?m.canSize:m.size}>{id=><TextInput id={id} required type="number" min={1} max={100000} step={1} value={size} onChange={e=>setSize(e.target.value)}/>}</FormField>
    <Button type="submit" disabled={feedback==='pending'||feedback==='unknown'}>{m.create}</Button>
  </form></details>;
}
function Receipt({card}:{card:Material}){
  const {locale}=useLocalization(),m=copy[locale],{send,feedback}=useResponsibility();
  const [bottles,setBottles]=useState(''),[price,setPrice]=useState('');
  return <form className="table-toolbar" onSubmit={e=>{e.preventDefault();void send({
    action:'material-receive',commandId:crypto.randomUUID(),materialId:card.id,expectedVersion:card.version,bottles:Number(bottles),cents:hundredths(price)
  });}}>
    <FormField label={aerosol(card.productCode)?m.cans:m.bottles}>{id=><TextInput id={id} required type="number" min={1} max={10000} step={1} value={bottles} onChange={e=>setBottles(e.target.value)}/>}</FormField>
    <FormField label={aerosol(card.productCode)?m.canPrice:m.price}>{id=><TextInput id={id} required inputMode="decimal" value={price} onChange={e=>setPrice(e.target.value)}/>}</FormField>
    <Button type="submit" disabled={feedback==='pending'||feedback==='unknown'||!Number.isFinite(hundredths(price))}>{m.receipt}</Button>
  </form>;
}
function History({card}:{card:Material}){
  const {locale,messages}=useLocalization(),m=copy[locale],{read}=useResponsibility();
  const [rows,setRows]=useState<StockEntry[]|null>(null),[failed,setFailed]=useState(false),[attempt,retry]=useState(0);
  useEffect(()=>{
    const ctrl=new AbortController();
    void read<StockEntry[]>({action:'stock-history',materialId:card.id},ctrl.signal).then(items=>{
      if(!ctrl.signal.aborted){setRows(items);setFailed(false);}
    }).catch(()=>{if(!ctrl.signal.aborted)setFailed(true);});
    return ()=>ctrl.abort();
  },[card.id,read,attempt]);
  if(failed)return <Button variant="secondary" onClick={()=>retry(n=>n+1)}>{messages.retry}</Button>;
  if(!rows)return <p role="status">{messages.stateLoading}</p>;
  return <section><h3>{m.log}</h3>{rows.length?<ol>{rows.map((entry,i)=><li key={i}>
    {entry.delta>0?'+':''}{ml(entry.delta,locale)} · {entry.bottles!==null?
      entry.bottles+' × '+new Intl.NumberFormat(locale,{style:'currency',currency:'EUR'}).format(entry.cents!/100):
      entry.orderNumber+' · '+entry.pairs+' '+m.pairs} · {entry.actor} · {new Intl.DateTimeFormat(locale,{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Berlin'}).format(entry.at)}
  </li>)}</ol>:<p>{m.empty}</p>}</section>;
}
export function MaterialShelf({cards}:{cards:Material[]}){
  const {hasPermission}=useStaffAccess(),{locale}=useLocalization(),m=copy[locale];
  const [selected,select]=useState(''),[open,setOpen]=useState(false);
  const card=cards.find(item=>item.id===selected)??(cards.length===1?cards[0]:undefined);
  if(!hasPermission('stock:manage'))return null;
  return <details className="panel stock-shelf" onToggle={e=>setOpen(e.currentTarget.open)}><summary>{m.title} · {cards.length}</summary>
    <NewMaterial key={cards.length}/>
    {cards.length>0&&<CardSelect cards={cards} id={card?.id??''} onSelect={select}/>}
    {card&&<><dl className="shift-measures">{[[m.received,card.received],[m.used,card.used],[m.balance,card.balance]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{ml(Number(value),locale)}</dd></div>)}</dl>
      <Receipt key={card.id+':'+card.version} card={card}/>{open&&<History key={card.id+':history:'+card.version} card={card}/>}</>}
  </details>;
}
export function LotMaterial({lot,cards}:{lot:QueueLot;cards:Material[]}){
  const {locale}=useLocalization(),m=copy[locale],{send,feedback}=useResponsibility();
  const [selected,select]=useState(''),[amount,setAmount]=useState('');
  const card=cards.find(item=>item.id===selected)??(cards.length===1?cards[0]:undefined);
  if(!lot.mine||lot.unit!=='pair'||!cards.length)return null;
  return <details className="stock-use"><summary>{m.use}</summary>
    <CardSelect cards={cards} id={card?.id??''} onSelect={select}/>
    {card&&<form className="table-toolbar" onSubmit={e=>{e.preventDefault();void send({
      action:'material-use',commandId:crypto.randomUUID(),materialId:card.id,expectedVersion:card.version,assignmentVersion:lot.version,lotId:lot.id,amount:hundredths(amount)
    });setAmount('');}}>
      <p>{m.balance} · {ml(card.balance,locale)}</p>
      <FormField label={m.amount}>{id=><TextInput id={id} required inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)}/>}</FormField>
      <Button type="submit" disabled={feedback==='pending'||feedback==='unknown'||!(hundredths(amount)>0)}>{m.use}</Button>
    </form>}
  </details>;
}
