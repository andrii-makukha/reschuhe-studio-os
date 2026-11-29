'use client';

import { useState } from 'react';
import { CustomerWorkspaceLink as Link } from '@/customer-workspace/customer-workspace-link';
import { Readout } from '@/day-summary/dial';
import { useDashboardRead } from '@/day-summary/use-day-summary';
import { feedbackSentiments, feedbackText, feedbackThemes, type FeedbackSentiment, type FeedbackTheme } from '@/feedback/contract';
import { formatDate } from '@/localization/formatting';
import { useLocalization } from '@/localization/localization-provider';
import type { Locale } from '@/localization/messages';
import { qualityText } from './quality-text';
import type { QualityClaim, QualityReport, QualityService } from './service-quality-contract';
import './service-quality.css';

function SourceLink({record, kind, locale}: {
  record: {id: string; orderId: string; orderNumber: string};
  kind: 'review' | 'return' | 'claim'; locale: Locale;
}) {
  const query = kind === 'review' ? '?feedback=' : '?quality=';
  const anchor = kind === 'review' ? '#order-feedback' : '#order-quality-source';
  return <Link className="qy-link" data-testid={'quality-' + kind + '-link'}
    aria-label={qualityText[locale].openOrder + ' · ' + record.orderNumber}
    href={'/orders/' + record.orderId + query + encodeURIComponent(record.id) + anchor}>
    {record.orderNumber} <span aria-hidden="true">↗</span>
  </Link>;
}

function Meter({ratio}: {ratio: number}) {
  return <span className="qy-meter" aria-hidden="true"><i style={{transform: 'scaleX(' + ratio + ')'}}/></span>;
}

function ServiceQuality({services, locale}: {services: QualityService[]; locale: Locale}) {
  const m = qualityText[locale];
  const [serviceId, choose] = useState<string | null>(null);
  const selected = services.find(service => service.serviceId === serviceId) ?? services[0];
  const percent = new Intl.NumberFormat(locale, {style: 'percent', maximumFractionDigits: 1});
  return <div className="qy-column">
    <section className="qy-card qy-checks" aria-labelledby="qy-checks-title">
      <h2 id="qy-checks-title">{m.ranking}</h2>
      <p className="qy-note">{m.basis}</p>
      {services.length ? <div className="qy-series" role="group" aria-labelledby="qy-checks-title">
        {services.map(service => {
          const rate = service.returned / service.checked;
          return <button type="button" key={service.serviceId} data-testid="quality-service" data-service-id={service.serviceId}
            aria-pressed={selected?.serviceId === service.serviceId} aria-controls="qy-returns" onClick={() => choose(service.serviceId)}>
            <strong>{locale === 'de' ? service.nameDe : service.nameRu}</strong><b>{percent.format(rate)}</b>
            <Meter ratio={rate}/><small>{service.returned} {m.fraction} {service.checked}</small>
          </button>;
        })}
      </div> : <p className="qy-empty">{m.noChecks}</p>}
    </section>
    {selected && <section className="qy-card qy-source-list" id="qy-returns" aria-labelledby="qy-returns-title">
      <header><div><p className="qy-context">{locale === 'de' ? selected.nameDe : selected.nameRu}</p>
        <h2 id="qy-returns-title">{m.events}</h2></div><span className="qy-count"><Readout value={selected.events} locale={locale}/></span></header>
      {selected.returns.length ? <>
        {selected.events > selected.returns.length && <p className="qy-note">{m.latest} · {selected.returns.length}</p>}
        <ol key={selected.serviceId} className="qy-entries">{selected.returns.map(record => <li key={record.id}>
          <div className="qy-entry-head"><SourceLink record={record} kind="return" locale={locale}/><time dateTime={new Date(record.occurredAt).toISOString()}>{formatDate(record.occurredAt, locale)}</time></div>
          <p>{record.reason}</p>{record.part > 0 && <small>{m.part} {record.part}</small>}
        </li>)}</ol>
      </> : <p className="qy-empty">{m.noReturns}</p>}
    </section>}
  </div>;
}

function CustomerVoices({report, locale}: {report: QualityReport; locale: Locale}) {
  const m = qualityText[locale], labels = feedbackText[locale];
  const [sentiment, setSentiment] = useState<FeedbackSentiment | 'all'>('all');
  const [selection, choose] = useState<FeedbackTheme | 'all'>('all');
  const groups = report.reviewGroups.filter(group => sentiment === 'all' || group.sentiment === sentiment);
  const topics = feedbackThemes.map(theme => ({
    theme, count: groups.reduce((sum, group) => sum + (group.theme === theme ? group.count : 0), 0),
  })).filter(topic => topic.count > 0).sort((a, b) => b.count - a.count);
  const total = groups.reduce((sum, group) => sum + group.count, 0);
  const topic = topics.find(item => item.theme === selection);
  const theme = topic?.theme ?? 'all';
  const matchCount = topic?.count ?? total;
  const reviews = report.reviews.filter(review => (sentiment === 'all' || review.sentiment === sentiment)
    && (theme === 'all' || theme === review.theme)).slice(0, 20);
  return <div className="qy-column">
    <section className="qy-card qy-voices" aria-labelledby="qy-voices-title">
      <header><h2 id="qy-voices-title">{m.voices}</h2>
        <label>{m.sentiment}<select data-testid="quality-sentiment" value={sentiment} onChange={event => {
          setSentiment(event.target.value as FeedbackSentiment | 'all'); choose('all');
        }}><option value="all">{m.allSentiments}</option>{feedbackSentiments.map(key =>
          <option key={key} value={key}>{labels.sentiments[key]}</option>)}</select></label>
      </header>
      <p className="qy-note">{m.reviewBasis}</p>
      {topics.length ? <div className="qy-topics" role="group" aria-labelledby="qy-voices-title">
        <button className="qy-all" type="button" aria-controls="qy-reviews" aria-pressed={theme === 'all'} onClick={() => choose('all')}>
          {m.allTopics} <b><Readout value={total} locale={locale}/></b></button>
        {topics.map(topic => <button className="qy-topic" type="button" data-testid="quality-theme" data-theme={topic.theme} key={topic.theme}
          aria-pressed={theme === topic.theme} aria-controls="qy-reviews" onClick={() => choose(topic.theme)}>
          <span>{labels.themes[topic.theme]}</span><Meter ratio={topic.count / total}/><b>{topic.count}</b>
        </button>)}
      </div> : <p className="qy-empty">{m.noTopics}</p>}
    </section>
    {report.reviewCount > 0 && <section id="qy-reviews" className="qy-card qy-source-list" aria-labelledby="qy-reviews-title">
      <header><div><p className="qy-context">{theme === 'all' ? m.allTopics : labels.themes[theme]}</p>
        <h2 id="qy-reviews-title">{m.reviews}</h2></div><span className="qy-count"><Readout value={matchCount} locale={locale}/></span></header>
      {matchCount > reviews.length && <p className="qy-note">{m.latest} · {reviews.length}</p>}
      {reviews.length ? <ol key={sentiment + theme} className="qy-entries">{reviews.map(review => <li key={review.id}>
        <div className="qy-entry-head"><SourceLink record={review} kind="review" locale={locale}/><time dateTime={new Date(review.occurredAt).toISOString()}>{formatDate(review.occurredAt, locale)}</time></div>
        <blockquote>{review.comment}</blockquote>
        <small>{labels.sentiments[review.sentiment]} · {labels.themes[review.theme]} · {(locale === 'de' ? review.nameDe : review.nameRu) ?? m.wholeOrder}</small>
      </li>)}</ol> : <p className="qy-empty">{m.noTopics}</p>}
    </section>}
  </div>;
}

function Claims({claims, total, locale}: {claims: QualityClaim[]; total: number; locale: Locale}) {
  const m = qualityText[locale];
  return <section className="qy-card qy-claims" aria-labelledby="qy-claims-title">
    <header><h2 id="qy-claims-title">{m.claims}</h2><span className="qy-count"><Readout value={total} locale={locale}/></span></header>
    {total > claims.length && <p className="qy-note">{m.latest} · {claims.length}</p>}
    {claims.length ? <ol className="qy-entries">{claims.map(claim => <li key={claim.id}>
      <div className="qy-entry-head"><SourceLink record={claim} kind="claim" locale={locale}/>
        <time dateTime={new Date(claim.occurredAt).toISOString()}>{formatDate(claim.occurredAt, locale)}</time></div>
      <p>{claim.reason}</p><small>{claim.id} · {claim.outcome ? m.closedClaim : m.openClaim}</small>
    </li>)}</ol> : <p className="qy-empty">{m.noClaims}</p>}
  </section>;
}

export function QualityDashboard() {
  const {locale} = useLocalization(), m = qualityText[locale];
  const {summary, failed, refresh} = useDashboardRead<QualityReport>('service-quality', {action: 'summary'});
  return <div className="qy-board" data-testid="quality-board">
    {summary ? <><p className="qy-period">{m.period}</p><div className="qy-grid">
      <ServiceQuality services={summary.services} locale={locale}/><CustomerVoices report={summary} locale={locale}/>
    </div><Claims claims={summary.claims} total={summary.claimCount} locale={locale}/></>
      : failed ? <p role="alert">{m.failed} <button type="button" className="button button-secondary" onClick={refresh}>{m.retry}</button></p>
      : <p className="day-wait" role="status">{m.loading}</p>}
  </div>;
}
