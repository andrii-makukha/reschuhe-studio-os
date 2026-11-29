'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Button, FormField, Select, TextInput } from '@/components/ui/controls';
import { useLocalization } from '@/localization/localization-provider';
import { formatDate } from '@/localization/formatting';
import './order-feedback.css';
import { useDocumentRequest } from '@/reception-documents/use-documents';
import { useStaffAccess } from '@/staff-access/access-provider';
import { feedbackSentiments, feedbackText, feedbackThemes, type FeedbackEntry, type FeedbackView } from './contract';

function FeedbackEditor({orderId, sourceId}: {orderId: string; sourceId: string | null}) {
  const {locale, messages} = useLocalization();
  const m = feedbackText[locale];
  const request = useDocumentRequest('customer-feedback');
  const [view, setView] = useState<FeedbackView | null>(null);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [serviceId, setService] = useState('');
  const [theme, setTheme] = useState('');
  const [sentiment, setSentiment] = useState('');
  const [comment, setComment] = useState('');
  const lock = useRef(false);
  const receipt = useRef<{payload: string; id: string} | null>(null);
  const focused = useRef<HTMLElement>(null);
  const read = useCallback(async (before?: string): Promise<FeedbackView> => {
    const response = await request({action:'view',orderId,sourceId,before});
    return (await response.json()).data;
  }, [request, orderId, sourceId]);
  useEffect(() => {
    let active = true;
    read().then(data => {if(active) setView(data);}).catch(() => {if(active) setError(true);});
    return () => {active = false;};
  }, [read,revision]);
  const selected = view?.selected?.id;
  useEffect(() => {
    if (selected) focused.current?.focus();
  }, [selected]);
  async function more() {
    if (!view?.hasMore || lock.current) return;
    lock.current = true; setBusy(true); setError(false);
    try {
      const next = await read(view.entries.at(-1)?.id);
      setView({...next, entries:[...view.entries, ...next.entries]});
    } catch {setError(true);} finally {lock.current=false; setBusy(false);}
  }
  async function record(event: FormEvent) {
    event.preventDefault();
    if (lock.current || !theme || !sentiment || !comment.trim()) return;
    const body = {action:'record',orderId,serviceId:serviceId || null,theme,sentiment,comment};
    const payload = JSON.stringify(body);
    if (receipt.current?.payload !== payload) receipt.current = {payload, id:crypto.randomUUID()};
    lock.current = true; setBusy(true); setSaved(false); setError(false);
    try {
      await request({...body, commandId:receipt.current.id});
      setComment(''); setSentiment(''); setService(''); setTheme(''); setSaved(true);
      receipt.current = null;
      setView(await read());
    } catch {setError(true);} finally {lock.current=false; setBusy(false);}
  }
  function entry(row: FeedbackEntry) {
    const service = view?.services.find(s => s.id === row.serviceId);
    return <article key={row.id} data-testid={'feedback-record-'+row.id} className="feedback-entry">
      <header><strong>{m.themes[row.theme]} · {m.sentiments[row.sentiment]}</strong>
        <small>{formatDate(row.recordedAt,locale,{dateStyle:'medium',timeStyle:'short'})}</small></header>
      <span className="field-help">{service ? (locale === 'de' ? service.nameDe : service.nameRu) : m.whole}</span>
      <p>{row.comment}</p>
    </article>;
  }
  return <>
    {error && <p role="alert">{m.error} <Button variant="ghost" onClick={()=>{setError(false);setRevision(n=>n+1);}}>{m.retry}</Button></p>}
    {!view && !error && <p role="status">{messages.stateLoading}</p>}
    {view && <>
      {sourceId && <section className="feedback-focused" ref={focused} tabIndex={-1} data-testid="feedback-focused">
        <h3>{m.source}</h3>{view.selected ? entry(view.selected) : <p>{m.unavailable}</p>}
      </section>}
      <form onSubmit={record} className="feedback-form">
        <h3>{m.form}</h3>
        <div className="feedback-fields">
          <FormField label={m.service}>{id=><Select id={id} value={serviceId} data-testid="feedback-service" disabled={busy} onChange={e=>setService(e.target.value)}>
            <option value="">{m.whole}</option>{view.services.map(service=><option key={service.id} value={service.id}>{locale==='de'?service.nameDe:service.nameRu}</option>)}
          </Select>}</FormField>
          <FormField label={m.theme}>{id=><Select id={id} required value={theme} data-testid="feedback-theme" disabled={busy} onChange={e=>setTheme(e.target.value)}>
            <option value="">{m.select}</option>{feedbackThemes.map(key=><option key={key} value={key}>{m.themes[key]}</option>)}
          </Select>}</FormField>
          <FormField label={m.sentiment}>{id=><Select id={id} required value={sentiment} data-testid="feedback-sentiment" disabled={busy} onChange={e=>setSentiment(e.target.value)}>
            <option value="">{m.select}</option>{feedbackSentiments.map(key=><option key={key} value={key}>{m.sentiments[key]}</option>)}
          </Select>}</FormField>
        </div>
        <FormField label={m.comment} help={m.hint}>{(id,description)=><TextInput id={id} aria-describedby={description} data-testid="feedback-comment" required maxLength={600} autoComplete="off" disabled={busy} value={comment} onChange={e=>setComment(e.target.value)}/>}</FormField>
        <Button type="submit" data-testid="feedback-save" disabled={busy || !theme || !sentiment || !comment.trim()}>{m.save}</Button>
        {saved && <p role="status">{m.saved}</p>}
      </form>
      <section><h3>{m.history}</h3>{view.entries.length ? view.entries.filter(row=>row.id!==sourceId).map(entry) : <p className="field-help">{m.empty}</p>}
        {view.hasMore && <Button variant="ghost" disabled={busy} onClick={()=>void more()}>{m.more}</Button>}
      </section>
    </>}
  </>;
}

function OrderFeedback({orderId,sourceId}: {orderId:string;sourceId:string|null}) {
  const {locale} = useLocalization(), m = feedbackText[locale];
  const [open,setOpen] = useState(Boolean(sourceId));
  return <section id="order-feedback" className="panel order-feedback" aria-labelledby="order-feedback-title">
    <div className="section-heading"><h2 id="order-feedback-title">{m.title}</h2>
      <Button variant="secondary" data-testid="feedback-open" aria-expanded={open} aria-controls="order-feedback-body" onClick={()=>setOpen(v=>!v)}>{open?m.close:m.open}</Button>
    </div>
    <div id="order-feedback-body">{open && <FeedbackEditor orderId={orderId} sourceId={sourceId}/>}</div>
  </section>;
}

export function OrderFeedbackPanel({orderId,sourceId}: {orderId:string;sourceId:string|null}) {
  const {session, transportSuspended, hasPermission} = useStaffAccess();
  return session && !transportSuspended && hasPermission('aftercare:open')
    ? <OrderFeedback key={[session.contextId,orderId,sourceId].join('/')} orderId={orderId} sourceId={sourceId}/> : null;
}
