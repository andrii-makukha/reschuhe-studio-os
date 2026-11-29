'use client';

import { useEffect, useRef } from 'react';
import { useSearchParams } from 'next/navigation';
import { useDashboardRead } from '@/day-summary/use-day-summary';
import { formatDate } from '@/localization/formatting';
import { useLocalization } from '@/localization/localization-provider';
import { qualityText } from './quality-text';
import type { QualitySource } from './service-quality-contract';
import './service-quality.css';

function SourceRecord({id, orderId}: {id: string; orderId: string}) {
  const {locale} = useLocalization(), m = qualityText[locale];
  const {summary, failed, refresh} = useDashboardRead<QualitySource>('service-quality', {action: 'source', id, orderId});
  const panel = useRef<HTMLElement>(null);
  const ready = !!summary;
  useEffect(() => {
    if (ready && panel.current) {
      panel.current.focus({preventScroll: true});
      panel.current.scrollIntoView({block: 'center', behavior: 'instant'});
    }
  }, [ready]);

  return <section ref={panel} id="order-quality-source" className="panel qy-origin" data-testid="order-quality-source"
    data-source-id={id} aria-labelledby="qy-origin-heading" tabIndex={-1}>
    <h2 id="qy-origin-heading">{summary?.kind === 'claim' ? m.claimSource : summary ? m.source : m.viewSources}</h2>
    {summary ? <>
      <p>{summary.record.orderNumber} · <time dateTime={new Date(summary.record.occurredAt).toISOString()}>
        {formatDate(summary.record.occurredAt, locale, {dateStyle: 'medium', timeStyle: 'short'})}</time></p>
      {summary.kind === 'return' ? <>
        <h3>{locale === 'de' ? summary.record.nameDe : summary.record.nameRu}</h3>
        <dl>{summary.record.part > 0 && <><dt>{m.part}</dt><dd>{summary.record.part}</dd></>}
          <dt>{m.reason}</dt><dd>{summary.record.reason}</dd>
          <dt>{m.instruction}</dt><dd>{summary.record.instruction}</dd></dl>
      </> : <>
        <h3>{summary.record.id} · {summary.record.outcome ? m.closedClaim : m.openClaim}</h3>
        <dl><dt>{m.tag}</dt><dd>{summary.record.tag}</dd><dt>{m.observation}</dt><dd>{summary.record.reason}</dd>
          {summary.record.outcome && <><dt>{m.outcome}</dt><dd>{summary.record.outcome}</dd></>}</dl>
      </>}
    </> : failed ? <p role="alert">{m.sourceError} <button className="button button-secondary" type="button" onClick={refresh}>{m.retry}</button></p>
      : <p role="status">{m.loading}</p>}
  </section>;
}

export function QualitySourcePanel({orderId}: {orderId: string}) {
  const id = useSearchParams().get('quality');
  return id ? <SourceRecord key={orderId + '/' + id} orderId={orderId} id={id}/> : null;
}
