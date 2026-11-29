"use client";
import {useEffect, useRef, useState} from 'react';
import Link from 'next/link';
import {Button,FormField,PageHeader,Select,TextInput} from '@/components/ui/controls';
import {formatCurrency,formatDate,formatNumber,formatPairQuantity,formatPieceQuantity} from '@/localization/formatting';
import {useLocalization} from '@/localization/localization-provider';
import {useStaffAccess} from '@/staff-access/access-provider';
import {usePickupRead} from '@/pickup/use-pickup-read';
import {useResponsibility} from '@/processing/responsibility-provider';
import {parseMoneyInput} from '@/service-pricing/money-calculation';
import type {CostOrderOption,OrderCost,WorkerRate} from './contract';
import { OverheadSettings } from './overhead-settings';
import './costing.css';

const copy={
  de:{overhead:'Gemeinkosten',full:'Vollkosten',details:'Arbeitskosten, Material und Verteilungsgrundlage',perHour:'€/Std.',
    noOverhead:'Arbeitszeit ohne festgelegte Verteilung',legacy:'Bei Ausgabe wurden nur die direkten Kosten festgeschrieben.',
    allocation:'Verteilung nach produktiver Zeit',title:'Auftragskosten',orders:'Kalkulation nach Auftrag',search:'Auftragsnummer suchen',empty:'Keine passenden Aufträge',
    rates:'Interne Stundensätze',worker:'Mitarbeitende',pick:'Person auswählen',hour:'Neuer Satz (€/Stunde)',apply:'Satz speichern',
    coverage:'Stundensätze hinterlegt',noWorkers:'Keine aktiven Mitarbeitenden für die Auftragsbearbeitung',current:'Aktueller Satz',noRate:'Noch kein Satz hinterlegt',from:'Gültig ab',rateHelp:'Der Satz gilt ab dem nächsten Start oder Fortsetzen einer Leistung.',
    initial:'Erstbearbeitung',redo:'Nacharbeit',total:'Direkte Kosten',service:'Leistung',time:'Arbeitszeit',used:'Verbrauch',labor:'Arbeitskosten',
    material:'Materialkosten',sum:'Summe',min:'Min.',phase:'Arbeitsgang',working:'Laufender Auftrag',closed:'Nach vollständiger Ausgabe festgeschrieben',
    partial:'Kalkulation unvollständig',noLabor:'Arbeitszeit ohne hinterlegten Satz',noPrice:'Verbrauch ohne Einkaufspreis',unassigned:'Verbrauch ohne zugeordnete Leistung',
    direct:'Erfasst werden abgeschlossene Arbeitsintervalle und gebuchte Materialentnahmen.',detail:'Auftragskarte öffnen',invalid:'Einen Betrag von 0,01 bis 10.000,00 € eingeben.'},
  ru:{overhead:'Накладные расходы',full:'Полная себестоимость',details:'Труд, материалы и основание распределения',perHour:'€/ч',
    noOverhead:'Рабочее время без правила распределения',legacy:'При выдаче этого заказа зафиксировали только прямую себестоимость.',
    allocation:'Распределение по продуктивному времени',title:'Себестоимость заказа',orders:'Расчёты по заказам',search:'Найти по номеру заказа',empty:'Подходящих заказов нет',
    rates:'Внутренние ставки труда',worker:'Сотрудник',pick:'Выбрать сотрудника',hour:'Новая ставка (€/час)',apply:'Сохранить ставку',
    coverage:'Ставки заданы',noWorkers:'Нет активных сотрудников с правом работы по заказам',current:'Текущая ставка',noRate:'Ставка ещё не задана',from:'Действует с',rateHelp:'Ставка применяется со следующего старта или возобновления услуги.',
    initial:'Основная работа',redo:'Доработка',total:'Прямая себестоимость',service:'Услуга',time:'Рабочее время',used:'Расход',labor:'Труд',
    material:'Материалы',sum:'Итого',min:'мин',phase:'Этап',working:'Заказ в работе',closed:'Зафиксировано после полной выдачи',
    partial:'Расчёт неполный',noLabor:'Время без зафиксированной ставки',noPrice:'Расход без закупочной цены',unassigned:'Расход без привязки к услуге',
    direct:'В расчёт входят завершённые рабочие интервалы и зарегистрированный расход материалов.',detail:'Открыть карточку заказа',invalid:'Введите ставку от 0,01 до 10 000,00 €.'}
} as const;

export function OrderCostPanel({orderId, focusServiceId}:{orderId:string; focusServiceId?:string|null}){
  const {locale,messages}=useLocalization(),m=copy[locale];
  const [nonce,refresh]=useState(0);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const service = focusServiceId && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(focusServiceId) ? focusServiceId : null;
  const {value,error}=usePickupRead<OrderCost & {focusedLineIds?:string[]}>(
    {action:'cost-order',orderId,...(service ? {focusServiceId:service} : {})},{nonce,poll:true}
  );
  const hasSelection = Boolean(value?.focusedLineIds?.length);
  useEffect(() => {
    const details = detailsRef.current;
    if (!hasSelection || !details) return;
    details.open = true;
    const target = details.querySelector<HTMLElement>('tr[data-margin-selected="true"][data-phase="rework"]')
      ?? details.querySelector<HTMLElement>('tr[data-margin-selected="true"]') ?? details.querySelector('summary');
    target?.focus({preventScroll:true});
    target?.scrollIntoView({block:'center', behavior:'instant'});
  }, [orderId, service, hasSelection]);
  const money=(c:number|null)=>c===null?'—':formatCurrency(c/100,locale);
  const minutes=(ms:number)=>formatNumber(ms/60000,locale)+' '+m.min;
  const volume=(q:number)=>formatNumber(q/100,locale)+(locale==='de'?' ml':' мл');
  if(error)return <Button onClick={()=>refresh(n=>n+1)}>{messages.retry}</Button>;
  if(!value)return <p role="status">{messages.stateLoading}</p>;
  return <section className="panel cost-panel" data-testid="order-cost" aria-label={m.title}>
    <div className="section-heading"><div><h2>{m.title} · {value.number}</h2>
      <p className="field-help">{value.closedAt===null?m.working:m.closed+' · '+formatDate(value.closedAt,locale,{dateStyle:'medium',timeStyle:'short'})}</p></div></div>
    <dl className="cost-totals">{([[m.total,value.totalCents],[m.overhead,value.overheadCents],[m.full,value.fullCents]] as const).map(([label,cents])=>
      <div key={label}><dt>{label}</dt><dd>{money(cents)}</dd></div>)}</dl>
    <div className="cost-table"><table><caption className="field-help">{m.direct}</caption><thead><tr>{[m.service,m.phase,m.time,m.total,m.overhead,m.full].map(h=><th key={h} scope="col">{h}</th>)}</tr></thead>
      <tbody>{value.lines.map(row=><tr key={row.lineId+row.rework}><th scope="row">{row.position} · {locale==='de'?row.nameDe:row.nameRu}<small className="field-help cost-quantity">{row.unit==='pair'?formatPairQuantity(row.quantity,locale):formatPieceQuantity(row.quantity,locale)}</small></th>
        <td>{row.rework?m.redo:m.initial}</td><td>{minutes(row.workMs)}</td><td>{money(row.totalCents)}</td><td>{money(row.overheadCents)}</td><td><strong>{money(row.fullCents)}</strong></td></tr>)}</tbody></table></div>
    <details className="cost-breakdown" data-testid="order-cost-breakdown" id="order-cost-breakdown" ref={detailsRef}><summary>{m.details}</summary>
      <div className="cost-table"><table><thead><tr>{[m.service,m.phase,m.labor,m.used,m.material,m.allocation].map(h =>
        <th key={h} scope="col">{h}</th>)}</tr></thead>
        <tbody>{value.lines.map(row => <tr key={row.lineId+row.rework} data-phase={row.rework ? 'rework' : 'initial'}
          data-margin-selected={value.focusedLineIds?.includes(row.lineId) || undefined} tabIndex={value.focusedLineIds?.includes(row.lineId) ? -1 : undefined}>
          <th scope="row">{row.position} · {locale==='de'?row.nameDe:row.nameRu}</th><td>{row.rework?m.redo:m.initial}</td>
          <td>{money(row.laborCents)}</td><td>{volume(row.volume)}</td><td>{money(row.materialCents)}</td>
          <td>{row.overheadShares.length ? row.overheadShares.map(share => <div key={share.version}>
            {minutes(share.workMs)} × {formatNumber(share.budgetCents/share.capacityHundredths,locale)} {m.perHour} · {money(share.cents)}
          </div>) : '—'}</td>
        </tr>)}</tbody></table></div>
    </details>
    {value.fullCents===null&&<div className="inline-notice"><strong>{m.partial}</strong>{value.legacyDirectOnly&&<p>{m.legacy}</p>}<ul>
      {value.lines.filter(r=>r.missingRateMs||r.unpricedVolume||r.missingOverheadMs).map(row=><li key={row.lineId+row.rework}>{locale==='de'?row.nameDe:row.nameRu} · {row.rework?m.redo:m.initial}
        {row.missingRateMs>0&&' · '+m.noLabor+' '+minutes(row.missingRateMs)}{row.unpricedVolume>0&&' · '+m.noPrice+' '+volume(row.unpricedVolume)}
        {row.missingOverheadMs>0&&' · '+m.noOverhead+' '+minutes(row.missingOverheadMs)}</li>)}
      {value.unattributedVolume>0&&<li>{m.unassigned} · {volume(value.unattributedVolume)}</li>}</ul></div>}
  </section>;
}

function RateEditor({worker}:{worker:WorkerRate}){
  const {locale,messages}=useLocalization(),m=copy[locale],{send,feedback,retry}=useResponsibility();
  const [raw,setRaw]=useState(''),[invalid,setInvalid]=useState(false);
  return <form className="cost-rate-form" onSubmit={e=>{
    e.preventDefault();let cents:number;
    try{cents=parseMoneyInput(raw);}catch{setInvalid(true);return;}
    if(cents<=0||cents>1000000){setInvalid(true);return;}
    setInvalid(false);
    void send({action:'cost-rate',workerId:worker.id,cents,expectedVersion:worker.version,commandId:crypto.randomUUID()});
  }}>
    <p>{worker.cents===null?m.noRate:m.current+' · '+formatCurrency(worker.cents/100,locale)+' · '+m.from+' '+formatDate(worker.since!,locale,{dateStyle:'medium',timeStyle:'short'})}</p>
    <FormField label={m.hour} help={m.rateHelp}>{(id,help)=><TextInput id={id} aria-describedby={help} inputMode="decimal" autoComplete="off" required value={raw} onChange={e=>{setRaw(e.target.value);setInvalid(false);}}/>}</FormField>
    <Button type="submit" disabled={feedback==='pending'||feedback==='unknown'}>{m.apply}</Button>
    {invalid&&<p role="alert">{m.invalid}</p>}
    {feedback&&<p role="status">{feedback==='done'?messages.qSaved:feedback==='pending'?messages.qSaving:feedback==='unknown'?messages.qUnknown:messages.qConflict}
      {feedback==='unknown'&&<Button type="button" onClick={()=>void retry()}>{messages.retry}</Button>}</p>}
  </form>;
}

export function FinanceWorkspace(){
  const {locale,messages}=useLocalization(),{session}=useStaffAccess(),m=copy[locale];
  return <FinanceContents key={session?.contextId} title={messages.navFinance} words={m}/>;
}
function FinanceContents({title,words:m}:{title:string;words:(typeof copy)[keyof typeof copy]}){
  const {messages}=useLocalization();
  const [query,search]=useState(''),[selected,select]=useState<CostOrderOption|null>(null),[person,setPerson]=useState(''),[nonce,refresh]=useState(0);
  const orders=usePickupRead<CostOrderOption[]>({action:'cost-orders',query},{delay:120,nonce});
  const workers=usePickupRead<WorkerRate[]>({action:'cost-workers'},{nonce});
  const worker=workers.value?.find(item=>item.id===person);
  return <><PageHeader title={title}/>
    <section className="panel cost-panel"><h2>{m.orders}</h2><FormField label={m.search}>{id=><TextInput id={id} type="search" maxLength={40} value={query} onChange={e=>{search(e.target.value);select(null);}}/>}</FormField>
      {orders.error?<Button onClick={()=>refresh(n=>n+1)}>{messages.retry}</Button>:!orders.value?<p role="status">{messages.stateLoading}</p>
        :orders.value.length?<div className="cost-orders">{orders.value.map(o=><button className="button button-secondary" key={o.id} aria-pressed={selected?.id===o.id} onClick={()=>select(o)}>{o.number}</button>)}</div>:<p className="field-help">{m.empty}</p>}
    </section>
    {selected&&<><OrderCostPanel key={selected.id} orderId={selected.id}/><Link className="field-help" href={'/orders/'+selected.id}>{m.detail}</Link></>}
    <details className="panel cost-panel"><summary><span>{m.rates}</span>{workers.value && <small className="cost-setup-status" data-testid="rate-coverage">{workers.value.length
      ? m.coverage+' · '+workers.value.filter(w=>w.cents!==null).length+' / '+workers.value.length : m.noWorkers}</small>}</summary>
      {workers.error?<Button onClick={()=>refresh(n=>n+1)}>{messages.retry}</Button>:<FormField label={m.worker}>{id=><Select id={id} value={person} onChange={e=>setPerson(e.target.value)}>
        <option value="">{m.pick}</option>{workers.value?.map(w=><option key={w.id} value={w.id}>{w.name}{w.cents===null?' · '+m.noRate:''}</option>)}</Select>}</FormField>}
      {worker&&<RateEditor key={worker.id+':'+worker.version} worker={worker}/>}
    </details>
    <OverheadSettings/>
  </>;
}
