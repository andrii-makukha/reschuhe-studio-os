import type { CSSProperties } from 'react';
import { CustomerWorkspaceLink as Link } from '@/customer-workspace/customer-workspace-link';
import { formatDate } from '@/localization/formatting';
import type { Locale } from '@/localization/messages';
import type { ShiftPlan, ShiftPlanOrder, ShiftPlanWorker } from './contract';
import { planText } from './shift-plan-text';

const minute = 60_000;
const fraction = (time: number, from: number, until: number) => Math.min(1, Math.max(0, (time - from) / (until - from)));
const at = (value: number, locale: Locale) => formatDate(value, locale, { hour: '2-digit', minute: '2-digit' });
const on = (value: number, locale: Locale) => formatDate(value, locale, { day: 'numeric', month: 'short' });
const kinds = ['shift', 'work', 'break', 'general', 'booking'] as const;
const label = (kind: typeof kinds[number], locale: Locale) => planText[locale][kind === 'shift' ? 'shifts' : kind];

function timeTicks(from: number, until: number) {
  // Snap internal ticks to the clock. The end labels give the full range separately.
  const step = ([15, 30, 60, 120, 180, 360, 720, 1440].find(n => (until - from) / minute / n <= 4) ?? 1440) * minute;
  const ticks = [from];
  for (let t = Math.ceil(from / step) * step; t < until; t += step) {
    if (fraction(t, from, until) > .12 && fraction(t, from, until) < .88) ticks.push(t);
  }
  return [...ticks, until];
}

function Span({ span, from, until, selected, locale }: {
  span: ShiftPlanWorker['spans'][number]; from: number; until: number; selected?: string; locale: Locale;
}) {
  if (span.end <= from || span.start >= until || span.end <= span.start) return null;
  const left = fraction(span.start, from, until);
  const width = fraction(span.end, from, until) - left;
  return <span className="sp-interval" data-kind={span.kind}
    data-selected={Boolean(selected && span.itemId === selected)}
    style={{left: (left * 100) + '%', width: (width * 100) + '%'}}
    title={[label(span.kind, locale), span.orderNumber, at(span.start, locale) + '–' + at(span.end, locale)].filter(Boolean).join(' · ')}>
    <i className="sp-interval-fill" />
  </span>;
}

export function ShiftTimeline({ plan, observedAt, selected, locale }: {
  plan: ShiftPlan; observedAt: number; selected?: ShiftPlanOrder; locale: Locale;
}) {
  const m = planText[locale], { from, until, workers } = plan;
  const betweenDays = on(from, locale) !== on(until, locale);
  const ticks = timeTicks(from, until);
  const now = fraction(observedAt, from, until);
  const spans = workers.flatMap(w => w.spans);
  const showsSelection = selected && spans.some(s => s.itemId === selected.itemId && s.end > from && s.start < until);
  return <section className="sp-chart" data-testid="plan-timeline" aria-labelledby="sp-chart-title">
    <header className="sp-title-row">
      <h2 id="sp-chart-title">{m.timeline}</h2>
      <span className="sp-clock-stamp"><i aria-hidden="true" />{m.clock} <time dateTime={new Date(observedAt).toISOString()}>{at(observedAt, locale)}</time></span>
    </header>
    <p className="sp-chart-date">{on(from, locale)}{betweenDays && ' – ' + on(until, locale)} · {m.berlin}</p>
    {plan.dryBox && <a className="sp-box-jump" href="#sp-dryer-title">
      <strong>{plan.dryBox.name}</strong><span>{m.free} {plan.dryBox.free}/{plan.dryBox.capacity} · {m.bookable} {plan.dryBox.bookable}</span><i aria-hidden="true">↓</i>
    </a>}
    <div className="sp-plot" style={{'--sp-now': (now * 100) + '%'} as CSSProperties}>
      <div className="sp-plot-grid" aria-hidden="true">
        {ticks.map(t => <i key={t} style={{left: (fraction(t, from, until) * 100) + '%'}} />)}
        <i className="sp-now" data-testid="plan-now" />
      </div>
      <div className="sp-scale" aria-hidden="true">
        {ticks.map((t, i) => <span key={t} data-edge={i === 0 ? 'start' : i === ticks.length - 1 ? 'end' : undefined}
          style={{left: (fraction(t, from, until) * 100) + '%'}}>{at(t, locale)}</span>)}
      </div>
      {workers.length ? <ul className="sp-lanes" data-testid="plan-staff" aria-label={m.team}>{workers.map((w, i) =>
        <li className="sp-lane" key={w.id} data-testid="plan-worker" data-worker-id={w.id} data-status={w.status}
          data-candidate={Boolean(selected?.candidateIds.includes(w.id))} style={{'--sp-delay': Math.min(i, 4) * 24 + 'ms'} as CSSProperties}>
          <span className="sp-lane-name">{w.name}<small>{selected?.candidateIds.includes(w.id) ? m.eligible :
            selected && w.status === 'available' ? m.ineligible : m.status[w.status]}</small></span>
          <div className="sp-lane-rail" aria-hidden="true">
            {w.spans.map((span, index) => <Span key={[span.kind, span.start, index].join('/')} span={span} from={from} until={until} selected={selected?.itemId} locale={locale} />)}
          </div>
        </li>)}</ul> : <p className="sp-no-lanes" data-testid="plan-staff">{m.noTeam}</p>}
    </div>
    <div className="sp-key" aria-label={m.legend}>
      {kinds.filter(kind => kind === 'shift' || spans.some(s => s.kind === kind)).map(kind => <span key={kind} data-kind={kind}><i aria-hidden="true" />{label(kind, locale)}</span>)}
    </div>
    {selected && <div className="sp-chart-focus" data-risk={selected.risk}>
      <strong>{selected.orderNumber} · {m.position} {selected.position}</strong>
      <span>{m[selected.risk]}{selected.dueDate && <> · <time dateTime={selected.dueDate}>{formatDate(new Date(selected.dueDate+'T12:00:00Z'), locale, {day:'numeric', month:'short'})}</time></>}</span>
      <small>{showsSelection ? m.traced : m.untraced}</small>
    </div>}
    <div className="sp-chart-foot">{spans.length > 0 && <details className="sp-times">
      <summary>{m.intervalList}</summary>
      {workers.filter(w => w.spans.length).map(w => <div className="sp-times-person" key={w.id}>
        <strong>{w.name}</strong><ul>{w.spans.map((s, i) =>
          <li key={i}><span>{label(s.kind, locale)}{s.orderNumber && ' · ' + s.orderNumber}</span>
            <span>{betweenDays && on(s.start, locale) + ' '}{at(s.start, locale)} – {betweenDays && on(s.end, locale) + ' '}{at(s.end, locale)}</span>
          </li>)}</ul>
      </div>)}
    </details>}<Link href="/shifts">{m.shiftsLink} ↗</Link></div>
  </section>;
}
