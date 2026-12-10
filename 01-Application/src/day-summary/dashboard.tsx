'use client';

import { useState } from 'react';
import { CustomerWorkspaceLink as Link } from '@/customer-workspace/customer-workspace-link';
import { useLocalization } from '@/localization/localization-provider';
import { formatDate, formatPairQuantity, formatPieceQuantity } from '@/localization/formatting';
import type { Locale } from '@/localization/messages';
import type { OrderUnit } from '@/order-workspace/order-contract';
import { dayStages, type DayLot, type DayStage, type DaySummary } from './contract';
import { FloorDial, Readout } from './dial';
import { dayText, type DayText } from './text';
import { useDaySummary } from './use-day-summary';
import { ShiftPlanDashboard } from './shift-plan';
import { SystemHealthDashboard } from '@/reports/system-health-dashboard';
import { healthText } from '@/reports/system-health-text';
import { QualityDashboard } from '@/reports/quality-dashboard';
import { qualityText } from '@/reports/quality-text';
import { MarginDashboard } from '@/reports/margin-dashboard';
import { marginText } from '@/reports/margin-text';
import { useStaffAccess } from '@/staff-access/access-provider';
import { planText } from './shift-plan-text';
import './day-summary.css';

type Filter = DayStage|'all'|'overdue'|'stopped';
const quantity=(n:number,unit:OrderUnit,locale:Locale)=>unit==='pair'?formatPairQuantity(n,locale):formatPieceQuantity(n,locale);
const clock=(time:number,locale:Locale)=>formatDate(time,locale,{hour:'2-digit',minute:'2-digit'});
const arrow=<span aria-hidden="true">↗</span>;

function SummaryBody({data,locale,text:m}:{data:DaySummary;locale:Locale;text:DayText}) {
  const [unit,setUnit]=useState<OrderUnit>('pair');
  const [filter,select]=useState<Filter>('all');
  const counts:Record<DayStage,number>={intake:0,working:0,review:0,rework:0,ready:0};
  for(const lot of data.lots)if(lot.unit===unit)counts[lot.stage]+=lot.quantity;
  const overdue=new Set(data.lots.filter(lot=>lot.overdue).map(lot=>lot.orderId)).size;
  const stopped=data.lots.filter(lot=>lot.hold).length;
  const rows=data.lots.filter(lot=>{
    if(filter==='overdue')return lot.overdue;
    if(filter==='stopped')return Boolean(lot.hold);
    return lot.unit===unit&&(filter==='all'||lot.stage===filter);
  });
  function choose(next:Filter){select(next);}
  const filters:{key:'overdue'|'stopped'|'corrections'|'stock';value:number;href?:string}[]=[
    {key:'overdue',value:overdue},{key:'stopped',value:stopped},
    {key:'corrections',value:data.pendingCorrections,href:'/shifts'},
    {key:'stock',value:data.stockDifferencesToday,href:'/inventory'},
  ];
  return <>
    <div className="day-front">
      <section className="day-floor" aria-labelledby="day-floor-title">
        <header className="day-floor-head"><h2 id="day-floor-title">{m.floor}</h2>
          <div className="day-units" role="group" aria-label={m.unit}>
            {(['pair','piece'] as const).map(key=><button type="button" key={key} aria-pressed={unit===key}
              onClick={()=>{setUnit(key);if(filter==='overdue'||filter==='stopped')select('all');}}>{m[key]}</button>)}
          </div>
        </header>
        <div className="day-production">
          <FloorDial counts={counts} choice={filter} select={choose} unit={unit} locale={locale} text={m}/>
          <div className="day-legend" role="group" aria-label={m.state}>
            {dayStages.map(stage=><button type="button" key={stage} data-stage={stage} data-testid={'day-state-'+stage}
              data-quantity={counts[stage]} aria-controls="day-details" aria-pressed={filter===stage} onClick={()=>choose(stage)}>
              <i aria-hidden="true"/><span>{m[stage]}</span><b><Readout value={counts[stage]} locale={locale}/></b>
            </button>)}
          </div>
        </div>
        <footer className="day-floor-foot"><span>{m.inventoryScope}</span>
          <span>{m.issued} <b>{quantity(data.issuedToday[unit],unit,locale)}</b></span>
        </footer>
      </section>
      <section className="day-attention" aria-labelledby="day-attention-title">
        <h2 id="day-attention-title">{m.attention}</h2>
        <div className="day-alerts">{filters.map(signal=>{
          const value=<><strong><Readout value={signal.value} locale={locale}/></strong><span>{m[signal.key]}</span>{arrow}</>;
          if(signal.href)return <Link key={signal.key} href={signal.href}>{value}</Link>;
          const key=signal.key as 'overdue'|'stopped';
          return <button type="button" key={key} onClick={()=>choose(key)} aria-controls="day-details" aria-pressed={filter===key}>{value}</button>;
        })}</div>
        {data.signInPauses.length>0&&<div className="day-pauses" data-testid="sign-in-pauses" role="group" aria-labelledby="day-pauses-title">
          <h3 id="day-pauses-title">{m.pauses}</h3><p>{m.pauseHelp}</p>
          <ul>{data.signInPauses.map(pause=><li key={pause.at}>
            <time dateTime={new Date(pause.at).toISOString()}>{formatDate(pause.at,locale,{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}</time>
            {' · '}{m.pauseLine.replace('{attempts}',String(pause.attempts))}
            {pause.profiles.length>0&&<> · {m.pauseProfiles}: {pause.profiles.join(', ')}</>}
            {pause.unknown>0&&<> · {m.pauseUnknown.replace('{n}',String(pause.unknown))}</>}
          </li>)}</ul>
        </div>}
      </section>
    </div>
    <div className="day-records">
      <section id="day-details" data-testid="day-details" className="day-detail" aria-labelledby="day-detail-title">
        <header><h2 id="day-detail-title">{m.detail} <span> / {filter==='all'?m.all:m[filter]}</span></h2>
          {filter!=='all'&&<button type="button" onClick={()=>choose('all')}>{m.all}</button>}</header>
        {rows.length?<ul className="day-lots" key={filter+unit}>{rows.map(lot=><LotRow key={lot.id} lot={lot} locale={locale} text={m}/>)}</ul>:
          <p className="day-empty">{m.none}</p>}
      </section>
      <section data-testid="day-shifts" className="day-shifts" aria-labelledby="day-shifts-title">
        <header><h2 id="day-shifts-title">{m.openShifts}</h2><strong><Readout value={data.openShifts.length} locale={locale}/></strong></header>
        {data.openShifts.length?<ul>{data.openShifts.map(shift=><li key={shift.id}>
          <div className="day-shift-person"><span className="day-shift-state" data-break={shift.state==='onBreak'} aria-hidden="true"/>
            <b>{shift.name}</b><span>{m[shift.state==='onBreak'?'onBreak':'onShift']}</span></div>
          <div className="day-shift-clock">{m.start} <time dateTime={new Date(shift.start).toISOString()}>{formatDate(shift.start,locale,{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}</time>
            {shift.activeOrder&&<> · <Link href={'/orders/'+shift.activeOrder.id}>{shift.activeOrder.number} {arrow}</Link></>}</div>
        </li>)}</ul>:<p className="day-empty">{m.noShifts}</p>}
        <Link className="day-journal" href="/shifts">{m.shifts} {arrow}</Link>
      </section>
    </div>
  </>;
}

function LotRow({lot,locale,text:m}:{lot:DayLot;locale:Locale;text:DayText}) {
  const tasks=lot.services.map(s=>locale==='de'?s.nameDe:s.nameRu).join(', ');
  return <li data-stage={lot.stage}>
    <div className="day-lot-identity"><Link href={'/orders/'+lot.orderId}>{lot.orderNumber} {arrow}</Link>
      <span className="day-tag"><i aria-hidden="true"/>{m[lot.stage]}</span></div>
    <div className="day-lot-body"><strong>{quantity(lot.quantity,lot.unit,locale)}</strong>{lot.category&&<span>{lot.category}</span>}</div>
    <dl><dt>{m.assignee}</dt><dd>{lot.assignee||m.noAssignee}</dd>
      {tasks&&<><dt>{m.service}</dt><dd>{tasks}</dd></>}
      {lot.reason&&<><dt>{m.reason}</dt><dd>{lot.reason}</dd></>}
      {lot.instruction&&<><dt>{m.instruction}</dt><dd>{lot.instruction}</dd></>}
      {lot.hold&&<><dt>{m[lot.hold.kind==='await-client'?'awaiting':'hold']}</dt><dd>{lot.hold.note}</dd></>}
      {lot.dueDate&&<><dt>{m.due}</dt><dd>{formatDate(new Date(lot.dueDate+'T12:00:00Z'),locale)}</dd></>}
    </dl>
  </li>;
}

export function DaySummaryDashboard() {
  const {locale}=useLocalization(),m=dayText[locale];
  const [view, setView] = useState<'close' | 'plan' | 'margin' | 'quality' | 'health'>('close');
  const {hasPermission}=useStaffAccess();
  const canMargin=hasPermission('workspace:finance') && hasPermission('workspace:reports');
  const financialView=view==='margin' && canMargin;
  const canReport = hasPermission('workspace:reports');
  const qualityView = view === 'quality' && canReport;
  const healthView = view === 'health' && canReport;
  const {summary,pending,failed,refresh}=useDaySummary();
  return <div className="day-board" data-testid="day-summary">
    <header className="day-header">
      <div>{summary&&<p className="day-date">{formatDate(summary.observedAt,locale,{weekday:'long',day:'numeric',month:'long',year:'numeric'})}</p>}
        <h1 id="page-heading" tabIndex={-1}>{healthView ? healthText[locale].title : qualityView ? qualityText[locale].title : financialView ? marginText[locale].tab : view === 'plan' ? planText[locale].title : m.title}</h1></div>
      <div className="sp-header-actions">
        <div className="sp-switch" role="group" aria-label={planText[locale].view}>
          <button type="button" data-testid="plan-close" aria-pressed={view === 'close'} onClick={() => setView('close')}>{m.title}</button>
          <button type="button" data-testid="plan-open" aria-pressed={view === 'plan'} onClick={() => setView('plan')}>{planText[locale].title}</button>
          {canMargin && <button type="button" data-testid="margin-open" aria-pressed={financialView} onClick={() => setView('margin')}>{marginText[locale].tab}</button>}
          {canReport && <button type="button" data-testid="quality-open" aria-pressed={qualityView} onClick={() => setView('quality')}>{qualityText[locale].tab}</button>}
          {canReport && <button type="button" data-testid="health-open" aria-pressed={healthView} onClick={() => setView('health')}>{healthText[locale].tab}</button>}
        </div>
        {!financialView && !qualityView && !healthView && <div className="day-update">{summary&&<span>{m.snapshot} · <time dateTime={new Date(summary.observedAt).toISOString()}>{clock(summary.observedAt,locale)}</time></span>}
        <button type="button" className="button button-secondary" data-testid="day-refresh" onClick={refresh} disabled={pending}>
          <span className="day-sync" aria-hidden="true">↻</span>{m.refresh}</button></div>}
      </div>
    </header>
    {healthView ? <SystemHealthDashboard/> : qualityView ? <QualityDashboard/> : financialView ? <MarginDashboard/> : summary ? (view === 'plan'
      ? <ShiftPlanDashboard plan={summary.shiftPlan} observedAt={summary.observedAt} locale={locale}/>
      : <SummaryBody data={summary} locale={locale} text={m}/>)
      : <p className="day-wait" role={failed?'alert':'status'}>{failed?m.failed:m.loading}</p>}
  </div>;
}
