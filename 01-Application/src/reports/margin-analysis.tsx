'use client';

import { createElement, useState } from 'react';
import { CustomerWorkspaceLink as Link } from '@/customer-workspace/customer-workspace-link';
import { formatCurrency, formatDate } from '@/localization/formatting';
import type { Locale } from '@/localization/messages';
import { useDashboardRead } from '@/day-summary/use-day-summary';
import type { MarginAmounts, MarginReturns, MarginWeek, ServiceMargin, ServiceMarginReport } from './service-margin-contract';
import { marginText } from './margin-text';
import '@/motion/rolling-readout.js';

type Metric = 'rate' | 'euro';
const money = (cents: number, locale: Locale) => formatCurrency(cents / 100, locale);
const number = (value: number, locale: Locale) => new Intl.NumberFormat(locale, {maximumFractionDigits: 2}).format(value);
const rate = (value: number, locale: Locale) => new Intl.NumberFormat(locale, {style:'percent',maximumFractionDigits:2}).format(value);
const roll = (text: string, locale: Locale) => createElement('rs-readout', {lang:locale}, text);
const serviceName = (s: ServiceMargin, locale: Locale) => locale === 'de' ? s.nameDe : s.nameRu;

export function weekLabel(week: MarginWeek, locale: Locale) {
  return new Intl.DateTimeFormat(locale, {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/Berlin'})
    .formatRange(new Date(week.from+'T12:00:00Z'), new Date(week.through+'T12:00:00Z'));
}

function change(service: ServiceMargin, metric: Metric): number | null {
  const a = service.previous, b = service.current;
  if (!a.orderCount || !b.orderCount) return null;
  if (metric === 'euro') return a.marginCents === null || b.marginCents === null ? null : (b.marginCents - a.marginCents) / 100;
  return a.rate === null || b.rate === null ? null : Math.round((b.rate - a.rate) * 10_000) / 100;
}

function signed(value: number, metric: Metric, locale: Locale) {
  const amount = metric === 'rate' ? number(Math.abs(value),locale)+' '+marginText[locale].points : formatCurrency(Math.abs(value),locale);
  return (value > 0 ? '+' : value < 0 ? '−' : '') + amount;
}

function WeekValue({value, week, locale}: {value: MarginAmounts; week: MarginWeek; locale: Locale}) {
  const m = marginText[locale];
  const amount = value.marginCents === null ? m.noValue : money(value.marginCents, locale);
  return <div className="mg-week">
    <dt>{weekLabel(week,locale)}</dt>
    <dd><strong>{value.orderCount ? roll(amount,locale) : '—'}</strong>
      <small>{!value.orderCount ? m.noOrders : value.incompleteOrders ? m.incomplete : value.rate === null ? m.noRevenue : m.rate+' '+rate(value.rate,locale)}</small></dd>
  </div>;
}

function sourceAmount(value: number | null, locale: Locale) {
  return value === null ? marginText[locale].noValue : roll(money(value,locale),locale);
}

function ReturnTrail({orderId, serviceId, locale}: {orderId:string;serviceId:string;locale:Locale}) {
  const m=marginText[locale];
  const {summary,failed,refresh}=useDashboardRead<MarginReturns>('service-margin',{action:'returns',orderId,serviceId});
  if(failed) return <p className="mg-error" role="alert">{m.failedSource} <button type="button" onClick={refresh}>{m.retry}</button></p>;
  if(!summary) return <p className="mg-issued" role="status">{m.sourceLoading}</p>;
  const time=(at:number)=>formatDate(at,locale,{hour:'2-digit',minute:'2-digit'});
  return <div className="mg-returns" data-testid="margin-returns">
    {!summary.returns.length && <p>{m.noReturns}</p>}
    {summary.returns.map(r=><article key={r.id}>
      <p className="mg-return-date">{m.returned} · {formatDate(r.occurredAt,locale,{day:'numeric',month:'short',year:'numeric'})} · {m.position} {r.position}</p>
      <h3>{r.reason}</h3><p>{r.instruction}</p>
      {!!r.work.length && <ul aria-label={m.labor}>{r.work.map((w,i)=><li key={i}>
        <span>{formatDate(w.startedAt,locale,{day:'numeric',month:'short'})} · {time(w.startedAt)}–{time(w.endedAt)}</span>
        <b>{number(w.workMs/60000,locale)} {m.minutes}</b></li>)}</ul>}
      {!!r.materials.length && <ul aria-label={m.material}>{r.materials.map((v,i)=><li key={i}>
        <span>{locale==='de'?v.nameDe:v.nameRu}</span><b>{number(v.hundredthsMl/100,locale)} {m.ml}</b></li>)}</ul>}
    </article>)}
  </div>;
}

const redoCents=(v:MarginAmounts)=>v.reworkLaborCents===null || v.reworkMaterialCents===null ? null : v.reworkLaborCents+v.reworkMaterialCents;

function SourceOrders({service, locale, report}: {service: ServiceMargin; locale: Locale; report: ServiceMarginReport}) {
  const m = marginText[locale];
  const [id, setId] = useState<string|null>(null);
  const orders = [...service.orders].sort((a,b) => Number(b.period==='current')-Number(a.period==='current') || (redoCents(b) ?? -1)-(redoCents(a) ?? -1) || b.closedAt-a.closedAt || a.orderNumber.localeCompare(b.orderNumber));
  const chosen = orders.find(o=>o.orderId===id) ?? orders[0];
  if (!chosen) return null;
  const redo = redoCents(chosen);
  return <section className="mg-source" aria-labelledby="mg-source-title">
    <section className="mg-source-list"><header className="mg-title"><h2 id="mg-source-title">{m.selectOrder}</h2><small>{orders.length}</small></header>
      <div className="mg-order-list" role="group" aria-label={m.chooseOrder}>{orders.map(o=>
        <button key={o.orderId} type="button" data-testid="margin-order" data-order-id={o.orderId} aria-pressed={o.orderId===chosen.orderId} aria-controls="mg-order" onClick={()=>setId(o.orderId)}>
          <strong>{o.orderNumber}<small>{m.totalRedo} · {sourceAmount(redoCents(o),locale)}</small></strong><span>{weekLabel(o.period === 'previous' ? report.previousWeek : report.currentWeek, locale)}</span>
          <span aria-hidden="true">›</span>
        </button>)}</div>
    </section>
    <section className="mg-order" id="mg-order" data-testid="margin-order-detail" data-order-id={chosen.orderId} aria-labelledby="mg-order-title">
      <header><div><p>{m.source} · {serviceName(service, locale)}</p><h2 id="mg-order-title">{chosen.orderNumber}</h2></div>
        <Link href={'/orders/'+chosen.orderId+'?marginService='+encodeURIComponent(service.serviceId)+'#order-cost-breakdown'} className="mg-link" data-testid="margin-open-order">{m.open} <span aria-hidden="true">↗</span></Link></header>
      <p className="mg-issued">{m.issued} · {formatDate(chosen.closedAt,locale,{day:'numeric',month:'short',year:'numeric'})}</p>
      <dl className="mg-receipt"><div><dt>{m.labor}</dt><dd data-testid="margin-redo-labor">{sourceAmount(chosen.reworkLaborCents,locale)}</dd></div>
        <div><dt>{m.material}</dt><dd data-testid="margin-redo-material">{sourceAmount(chosen.reworkMaterialCents,locale)}</dd></div>
        <div><dt>{m.totalRedo}</dt><dd>{sourceAmount(redo,locale)}</dd></div></dl>
      <ReturnTrail orderId={chosen.orderId} serviceId={service.serviceId} locale={locale}/>
      <details><summary>{m.sourceScope}</summary><dl className="mg-ledger">
        <div><dt>{m.net}</dt><dd>{money(chosen.netCents,locale)}</dd></div>
        <div><dt>{m.initial}</dt><dd>{sourceAmount(chosen.initialCents,locale)}</dd></div>
        <div><dt>{m.profit}</dt><dd>{sourceAmount(chosen.marginCents,locale)}</dd></div>
      </dl></details>
    </section>
  </section>;
}

export function MarginAnalysis({report,locale}: {report: ServiceMarginReport; locale: Locale}) {
  const m = marginText[locale];
  const [chosen, select] = useState<string|null>(null);
  const [metric, setMetric] = useState<Metric>('rate');
  const rows = report.services.map(s => ({service:s,delta:change(s,metric)})).sort((a,b)=>
    (a.delta ?? Infinity) - (b.delta ?? Infinity) || serviceName(a.service,locale).localeCompare(serviceName(b.service,locale),locale));
  const service = rows.find(r => r.service.serviceId === chosen)?.service ?? rows[0]?.service;
  if (!service) return null;
  const max = rows.reduce((limit,row)=>Math.max(limit, Math.abs(row.delta ?? 0)), 1);
  const current = change(service,metric);
  return <>
    <div className="mg-main">
      <section className="mg-chart" data-testid="margin-chart" aria-labelledby="mg-chart-title">
        <header className="mg-title"><h2 id="mg-chart-title">{m.heading}</h2>
          <div className="mg-switch" role="group" aria-label={m.scale}>
            <button type="button" data-testid="margin-metric-rate" aria-pressed={metric==='rate'} onClick={()=>setMetric('rate')} aria-label={m.rateControl}>{m.points}</button>
            <button type="button" data-testid="margin-metric-eur" aria-pressed={metric==='euro'} onClick={()=>setMetric('euro')} aria-label={m.euroControl}>€</button>
          </div></header>
        <p className="mg-total">{m.allServices} · {metric === 'rate' ? m.rate : m.amount} <strong>{[report.previous,report.current].map(v=>
          !v.orderCount ? m.noOrders : v.incompleteOrders ? m.incomplete : metric === 'rate' ? (v.rate===null ? m.noRevenue : rate(v.rate,locale)) : sourceAmount(v.marginCents,locale)).join(' → ')}</strong></p>
        <div className="mg-axis" aria-hidden="true"><span/><div><span>{signed(-max,metric,locale)}</span><i>0</i><span>{signed(max,metric,locale)}</span></div><span/></div>
        <div className="mg-series" role="group" aria-label={m.heading}>{rows.map(({service:s,delta})=>{
          const direction = delta===null ? 'unknown' : delta>0 ? 'up' : delta<0 ? 'down' : 'flat';
          return <button type="button" className="mg-row" key={s.serviceId} data-testid="margin-service" data-service-id={s.serviceId}
            data-direction={direction} aria-pressed={service.serviceId===s.serviceId} aria-controls="mg-selected" onClick={()=>select(s.serviceId)}>
            <span className="mg-label">{serviceName(s,locale)}</span>
            <span className="mg-rail" aria-hidden="true">{delta!==null && <i className="mg-bar" style={{width:Math.abs(delta)/max*50+'%'}}>
              <i key={metric} className="mg-bar-fill"/></i>}</span>
            <span className="mg-value"><b>{delta===null ? '—' : roll(signed(delta,metric,locale),locale)}</b><small>{m[direction]}</small></span>
          </button>;
        })}</div>
      </section>
      <section className="mg-focus" id="mg-selected" data-testid="margin-service-detail" data-service-id={service.serviceId} aria-labelledby="mg-selected-title">
        <p className="mg-overline">{metric==='rate'?m.rate:m.amount}</p>
        <h2 id="mg-selected-title">{serviceName(service,locale)}</h2>
        <p className="mg-delta" data-loss={current!==null && current<0}>{current===null ? m.unknown : roll(signed(current,metric,locale),locale)}</p>
        <dl className="mg-weeks"><WeekValue value={service.previous} week={report.previousWeek} locale={locale}/><WeekValue value={service.current} week={report.currentWeek} locale={locale}/></dl>
        <a className="mg-downlink" href="#mg-source-title">{m.selectOrder} · {service.orders.length} <span aria-hidden="true">↓</span></a>
      </section>
    </div>
    <SourceOrders key={service.serviceId} service={service} locale={locale} report={report}/>
  </>;
}
