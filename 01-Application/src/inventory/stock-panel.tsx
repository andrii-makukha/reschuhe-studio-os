"use client";
import { PreparationGuide } from './preparation-guide';
import {useEffect,useState} from 'react';
import {Button,FormField,Select,TextInput} from '@/components/ui/controls';
import type {MaterialProfile} from './profile';
import {useStaffAccess} from '@/staff-access/access-provider';
import {useLocalization} from '@/localization/localization-provider';
import {useResponsibility} from '@/processing/responsibility-provider';
import type {QueueLot} from '@/processing/queue-contract';
import {StockCountForm,countCopy,ml} from './count-form';
import {hundredths,type Material,type StockEntry} from './materials';

const copy={
 de:{item:'Position',part:'Teilpartie',service:'Leistung',primary:'Erstbearbeitung',redo:'Nacharbeit',legacy:'Frühere Buchung ohne Leistungszuordnung',chooseService:'Leistung wählen',title:'Materiallager',create:'Material anlegen',source:'Produktvorlage',custom:'Eigenes Material',name:'Materialname',size:'Füllmenge je Flasche (ml)',card:'Material',receipt:'Wareneingang buchen',bottles:'Anzahl Flaschen',price:'Nettopreis je Flasche (€)',balance:'Bestand',received:'Eingang',used:'Verbrauch',use:'Materialverbrauch buchen',amount:'Gesamtverbrauch der Partie (ml)',log:'Letzte 50 Bewegungen',empty:'Noch keine Buchungen.',choose:'Material wählen',pairs:'Paar',canSize:'Füllmenge je Dose (ml)',cans:'Anzahl Dosen',canPrice:'Nettopreis je Dose (€)'},
 ru:{item:'Позиция',part:'Часть партии',service:'Услуга',primary:'Основная работа',redo:'Доработка',legacy:'Прежнее списание без привязки к услуге',chooseService:'Выберите услугу',title:'Склад материалов',create:'Создать карточку',source:'Средство из каталога',custom:'Свой материал',name:'Название материала',size:'Объём одного флакона (мл)',card:'Материал',receipt:'Принять поставку',bottles:'Количество флаконов',price:'Цена за флакон без НДС (€)',balance:'Остаток',received:'Приход',used:'Расход',use:'Списать материал',amount:'Общий расход на партию (мл)',log:'Последние 50 движений',empty:'Движений пока нет.',choose:'Выберите материал',pairs:'пар',canSize:'Объём одного баллона (мл)',cans:'Количество баллонов',canPrice:'Цена за баллон без НДС (€)'}
};
function aerosol(code:string|null){return code==='H'||code==='D';}
function CardSelect({cards,id,onSelect}:{cards:Material[];id:string;onSelect:(id:string)=>void}){
  const {locale}=useLocalization(),m=copy[locale];
  return <FormField label={m.card}>{field=><Select id={field} value={id} onChange={e=>onSelect(e.target.value)}>
    <option value="">{m.choose}</option>{cards.map(c=><option key={c.id} value={c.id}>{locale==='ru'?c.labelRu??c.name:c.labelDe??c.name} · {c.bottleMl} {locale==='ru'?'мл':'ml'}</option>)}
  </Select>}</FormField>;
}
export function PackageForm({profile}:{profile?:MaterialProfile}){
  const {locale}=useLocalization(),m=copy[locale],{send,feedback}=useResponsibility();
  const [name,setName]=useState(''),[size,setSize]=useState('');
  const title=profile?'ScarpaVapor '+profile.code:name.trim();
  const label=profile?(locale==='ru'?'Сохранить объём':'Füllmenge speichern'):m.create;
  return <form className="inventory-form" onSubmit={e=>{
    e.preventDefault();void send({action:'material-create',commandId:crypto.randomUUID(),name:title,bottleMl:Number(size),productCode:profile?.code??null});
  }}>
    {!profile&&<FormField label={m.name}>{id=><TextInput id={id} required maxLength={120} value={name} onChange={e=>setName(e.target.value)}/>}</FormField>}
    <FormField label={aerosol(profile?.code??null)?m.canSize:m.size}>{id=><TextInput id={id} required type="number" min={1} max={100000} step={1} value={size} onChange={e=>setSize(e.target.value)}/>}</FormField>
    <Button type="submit" disabled={feedback==='pending'||feedback==='unknown'}>{label}</Button>
  </form>;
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
  return <section>{rows.length?<ol>{rows.map((entry,i)=><li key={i}>
    {entry.delta>0?'+':''}{ml(entry.delta,locale)} · {entry.countReason?countCopy[locale][entry.countReason]:entry.bottles!==null?
      entry.bottles+' × '+new Intl.NumberFormat(locale,{style:'currency',currency:'EUR'}).format(entry.cents!/100):
      entry.orderNumber+' · '+entry.pairs+' '+m.pairs} · {entry.actor} · {new Intl.DateTimeFormat(locale,{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Berlin'}).format(entry.at)}
    {entry.counted!==null&&<div>{countCopy[locale].book} · {ml(entry.counted-entry.delta,locale)} → {ml(entry.counted,locale)}{entry.countNote&&' · '+entry.countNote}</div>}
    {entry.orderNumber&&<div>{entry.assetNumber??(m.item+' '+entry.position)}{entry.part?' · '+m.part+' '+entry.part:''}</div>}
    {entry.orderNumber&&<div>{(locale==='ru'?entry.serviceRu:entry.serviceDe)??m.legacy}{entry.qualityVersion!==null&&' · '+(entry.qualityVersion>0?m.redo:m.primary)}{entry.returnReason&&' · '+entry.returnReason}</div>}
  </li>)}</ol>:<p>{m.empty}</p>}</section>;
}
export function StockDetail({card}:{card:Material}){
  const {hasPermission}=useStaffAccess(),{locale}=useLocalization(),m=copy[locale];
  return <section className="inventory-detail">
    <dl className="shift-measures">{[[m.received,card.received],[m.used,card.used],[m.balance,card.balance]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{ml(Number(value),locale)}</dd></div>)}</dl>
    {card.used>0&&<p>{m.primary} · {ml(card.initialUse,locale)}<br/>{m.redo} · {ml(card.reworkUse,locale)}
      {card.used>card.initialUse+card.reworkUse&&<><br/>{m.legacy} · {ml(card.used-card.initialUse-card.reworkUse,locale)}</>}</p>}
    {card.adjustment!==0&&<p>{countCopy[locale].adjustment} · {ml(card.adjustment,locale)}</p>}
    {hasPermission('stock:manage')&&<><StockCountForm key={card.id} card={card}/><Receipt key={card.version} card={card}/><details><summary>{m.log}</summary><History key={card.version} card={card}/></details></>}
  </section>;
}
export function LotMaterial({lot,cards}:{lot:QueueLot;cards:Material[]}){
  const {locale}=useLocalization(),m=copy[locale],{send,feedback}=useResponsibility();
  const [selected,select]=useState(''),[amount,setAmount]=useState('');
  const card=cards.find(item=>item.id===selected)??(cards.length===1?cards[0]:undefined);
  const [chosenLine,setLine]=useState('');
  const redo=lot.quality.stage==='rework';
  const services=redo?lot.services.filter(s=>lot.quality.task?.lines.includes(s.lineId)):lot.services;
  const line=services.find(s=>s.lineId===chosenLine)??(services.length===1?services[0]:undefined);
  if(!lot.mine||lot.unit!=='pair'||!cards.length||(!redo&&lot.quality.stage!=='working')||
    (lot.review&&lot.review.kind!=='release'))return null;
  return <details className="stock-use"><summary>{m.use}</summary>
    <p>{redo?m.redo:m.primary}{redo&&lot.quality.task&&' · '+lot.quality.task.reason}</p>
    <FormField label={m.service}>{id=><Select id={id} value={line?.lineId??''} onChange={e=>setLine(e.target.value)}>
      <option value="">{m.chooseService}</option>{services.map(s=><option key={s.lineId} value={s.lineId}>{locale==='ru'?s.nameRu:s.nameDe}</option>)}
    </Select>}</FormField>
    <CardSelect cards={cards} id={card?.id??''} onSelect={select}/>
    {card&&<PreparationGuide code={card.productCode} locale={locale}/>}
    {card&&<form className="table-toolbar" onSubmit={e=>{e.preventDefault();if(!line)return;void send({
      lineId:line.lineId,qualityVersion:lot.quality.version, action:'material-use',commandId:crypto.randomUUID(),materialId:card.id,expectedVersion:card.version,assignmentVersion:lot.version,lotId:lot.id,amount:hundredths(amount)
    });setAmount('');}}>
      <p>{m.balance} · {ml(card.balance,locale)}</p>
      <FormField label={m.amount}>{id=><TextInput id={id} required inputMode="decimal" value={amount} onChange={e=>setAmount(e.target.value)}/>}</FormField>
      <Button type="submit" disabled={feedback==='pending'||feedback==='unknown'||!line||!(hundredths(amount)>0)}>{m.use}</Button>
    </form>}
  </details>;
}
