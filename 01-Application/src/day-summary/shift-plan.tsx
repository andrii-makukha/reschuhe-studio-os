'use client';

import { useState } from 'react';
import { CustomerWorkspaceLink as Link } from '@/customer-workspace/customer-workspace-link';
import { formatDate, formatNumber } from '@/localization/formatting';
import type { Locale } from '@/localization/messages';
import { initialQueueQuery } from '@/processing/queue-contract';
import { useResponsibility } from '@/processing/responsibility-provider';
import type { ShiftPlan, ShiftPlanDryBox, ShiftPlanOrder, ShiftPlanWorker } from './contract';
import { Readout } from './dial';
import { planText } from './shift-plan-text';
import { ShiftTimeline } from './shift-plan-timeline';
import './shift-plan.css';

const outbound = <span aria-hidden="true">↗</span>;

function OrderFocus({ order, workers, locale }: { order?: ShiftPlanOrder; workers: ShiftPlanWorker[]; locale: Locale }) {
  const m = planText[locale];
  const { updateView } = useResponsibility();
  const candidates = workers.filter(w => order?.candidateIds.includes(w.id));
  const candidacy = candidates.map(w => w.name).join(', ');
  const gap = order?.reason === 'shortfall' && order.neededMinutes !== null && order.bookedMinutes !== null
    ? order.neededMinutes - order.bookedMinutes : 0;
  return <section className="sp-focus" data-testid="plan-detail" data-risk={order?.risk} data-reason={order?.reason} aria-labelledby="sp-focus-title">
    <div className="sp-focus-top"><span>{m.detail}</span>
      {order && <span className="sp-status" data-risk={order.risk}><i aria-hidden="true"/>{m[order.risk]}</span>}
    </div>
    {order ? <>
      <div className="sp-priority" key={order.itemId}>
        <h2 id="sp-focus-title">{order.orderNumber}</h2>
        <p className="sp-position">{m.position} {order.position}</p>
        <p className="sp-reason">{m.reasons[order.reason]}</p>
        <div className="sp-due"><span>{m.due}</span>{order.dueDate ? <time dateTime={order.dueDate}>
          {formatDate(new Date(order.dueDate+'T12:00:00Z'), locale, {day:'numeric', month:'short', year:'numeric'})}</time> : <b>{m.dueUnknown}</b>}</div>
      </div>
      <dl className="sp-budget">
        {(['neededMinutes', 'bookedMinutes'] as const).map((key, i) => <div key={key}><dt>{i === 0 ? m.needed : m.booked}</dt>
          <dd>{order[key] === null ? <span className="sp-unestimated">{m.unknownValue}</span> : <><Readout value={order[key]} locale={locale}/> <small>{m.minutes}</small></>}</dd></div>)}
      </dl>
      {gap > 0 && order.neededMinutes !== null && <div className="sp-shortfall">
        <div className="sp-cover-track" aria-hidden="true"><i style={{width: 100 * (1 - gap / order.neededMinutes) + '%'}}/></div>
        <span>{m.shortBy} <b><Readout value={gap} locale={locale}/> {m.minutes}</b></span>
      </div>}
      <p className="sp-recommend">{candidacy ? <><span>{m.canTake}</span><b>{candidacy}</b></> : m.noCandidate}</p>
      <div className="sp-actions"><Link href="/processing" className="sp-primary" onNavigate={() => updateView({
        search: order.orderNumber, filter: {...initialQueueQuery, query: order.orderNumber}, group:'', focusedLot:undefined, panel:'cast',
      })}>{m.openQueue} {outbound}</Link>
        <Link className="sp-secondary" href={'/orders/' + order.orderId}>{m.openOrder} {outbound}</Link>
      </div>
    </> : <><h2 id="sp-focus-title">{m.none}</h2><p className="sp-reason">{m.emptyFocus}</p></>}
  </section>;
}

function DryBox({ box, locale }: { box: ShiftPlanDryBox | null; locale: Locale }) {
  const m = planText[locale];
  return <section className="sp-dryer" data-testid="plan-dryer" data-capacity={box?.capacity} data-free={box?.free}
    data-occupied={box?.occupied} data-bookable={box?.bookable} data-fault={box?.outOfOrder} aria-labelledby="sp-dryer-title">
    <header className="sp-title-row"><h2 id="sp-dryer-title">{box?.name ?? m.dryer}</h2></header>
    {box ? <>
      <div className="sp-dry-grid">
        <div className="sp-cabinet" role="img" aria-label={m.occupied + ' ' + box.occupied + ' / ' + box.capacity}>
          <div className="sp-cap" aria-hidden="true"><i/><b/></div>
          {box.capacity <= 48 ? <div className="sp-cells" aria-hidden="true">
            {Array.from({ length: box.capacity }, (_, i) => <i key={i} data-testid="plan-bay" data-occupied={i < box.occupied}/>)}
          </div> : <div className="sp-capacity-meter" aria-hidden="true"><i style={{width: (100 * box.occupied / box.capacity) + '%'}}/></div>}
          <div className="sp-cabinet-base" aria-hidden="true"/>
        </div>
        <div className="sp-dry-metrics">
          <span>{m.free}</span>
          <div className="sp-dry-number"><strong><Readout value={box.free} locale={locale}/></strong><small> / {formatNumber(box.capacity, locale)}</small></div>
          <dl><div><dt>{m.occupied}</dt><dd><Readout value={box.occupied} locale={locale}/></dd></div>
            <div><dt>{m.bookable}</dt><dd><Readout value={box.bookable} locale={locale}/></dd></div></dl>
        </div>
      </div>
      <div className="sp-box-note"><i aria-hidden="true"/><div><p>{box.outOfOrder ? m.fault : box.occupied ? m.unload : m.ready}</p>
        {box.orderNumber && <span>{m.currentBatch} · {box.orderNumber}</span>}</div></div>
    </> : <p className="sp-empty">{m.noDryer}</p>}
  </section>;
}

export function ShiftPlanDashboard({ plan, observedAt, locale }: { plan: ShiftPlan; observedAt: number; locale: Locale }) {
  const m = planText[locale];
  const [chosen, setChosen] = useState<string | null>(null);
  const order = plan.orders.find(o => o.itemId === chosen) ?? plan.orders[0];
  return <div className="sp-board" data-testid="shift-plan">
    <div className="sp-layout">
        <ShiftTimeline plan={plan} observedAt={observedAt} selected={order} locale={locale}/>
        <OrderFocus order={order} workers={plan.workers} locale={locale}/>
        <DryBox box={plan.dryBox} locale={locale}/>
        <section className="sp-orders" aria-labelledby="sp-orders-title">
          <header className="sp-title-row"><h2 id="sp-orders-title">{m.orders}</h2><b><Readout value={plan.orders.length} locale={locale}/></b></header>
          {plan.orders.length ? <div className="sp-orders-list" role="group" aria-label={m.choose}>
            {plan.orders.map(o => <button type="button" key={o.itemId} data-testid="plan-order" data-risk={o.risk} data-item-id={o.itemId}
              aria-controls="sp-focus-title" aria-pressed={o.itemId === order?.itemId} onClick={() => setChosen(o.itemId)}>
              <span className="sp-order-id"><i aria-hidden="true"/><strong>{o.orderNumber}</strong><small>{m.position} {o.position}</small></span>
              <span className="sp-order-state">{m[o.risk]} <i aria-hidden="true">›</i></span>
            </button>)}
          </div> : <p className="sp-empty">{m.none}</p>}
        </section>
    </div>
  </div>;
}
