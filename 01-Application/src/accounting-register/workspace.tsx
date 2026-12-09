'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, DataTable, TextInput } from '@/components/ui/controls';
import { useLocalization } from '@/localization/localization-provider';
import { formatDate } from '@/localization/formatting';
import { documentMoney } from '@/reception-documents/contract';
import { LocalPdfViewer } from '@/reception-documents/pdf-viewer';
import { useDocumentRequest } from '@/reception-documents/use-documents';
import { berlinDate } from '@/shifts/berlin-calendar';
import type { AccountingRegister, RegisterPeriod, RegisterRow } from './contract';
import { registerScope } from './scope';
import { registerText } from './text';
import './workspace.css';
import { ConflictState } from '@/components/ui/states';

function currentMonth(): RegisterPeriod {
  const from = berlinDate(Date.now()).slice(0, 7) + '-01';
  const end = new Date(from + 'T12:00:00Z');
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  return { from, until: end.toISOString().slice(0, 10) };
}

function RegisterPdf({ row, close }: { row: RegisterRow; close: () => void }) {
  const { locale } = useLocalization();
  const correction = row.kind === 'correction';
  const read = useCallback((request: ReturnType<typeof useDocumentRequest>) => request(correction
    ? { orderId: row.orderId, invoiceId: row.invoiceId, correctionId: row.id }
    : { orderId: row.orderId, id: row.id }, true), [row, correction]);
  return <LocalPdfViewer title={registerText[locale][row.kind] + ' · ' + row.number} number={row.number}
    endpoint={correction ? 'invoice-archive' : 'reception-documents'} read={read} onClose={close} testId="register-pdf"/>;
}

function PeriodReport({ period, refresh }: { period: RegisterPeriod; refresh: () => void }) {
  const { locale } = useLocalization(), m = registerText[locale];
  const request = useDocumentRequest('accounting-register');
  const [register, setRegister] = useState<AccountingRegister | null>(null);
  const [failure, setFailure] = useState<'' | 'error' | 'conflict'>('');
  const [downloading, setDownloading] = useState(false);
  const [limit, setLimit] = useState(25);
  const [pdf, setPdf] = useState<RegisterRow | null>(null);
  const active = useRef(false);
  useEffect(() => {
    active.current = true;
    let current = true;
    request({ action: 'view', ...period }).then(r => r.json()).then(({ data }) => {
      if (current) setRegister(data);
    }).catch(() => { if (current) setFailure('error'); });
    return () => { active.current = false; current = false; };
  }, [period, request]);
  const money = (n: number) => documentMoney(n, locale);
  async function download(action: 'csv' | 'zip') {
    if (!register || downloading) return;
    setDownloading(true); setFailure('');
    try {
      const response = await request({ action, ...period, version: register.version, locale });
      const blob = await response.blob();
      if (!active.current) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'ReSchuhe-Register_' + period.from + '_' + period.until + '_' + locale + '.' + action;
      document.body.appendChild(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      if (active.current) setFailure(error instanceof Error && error.message === 'CONFLICT' ? 'conflict' : 'error');
    } finally { if (active.current) setDownloading(false); }
  }
  // F72: a receipt issued meanwhile is the first shared ConflictState; other failures keep the plain alert.
  const error = failure === 'conflict' ? <ConflictState description={m.conflict} onRefresh={refresh} /> : failure && <p role="alert">{m[failure]} <Button variant="secondary" onClick={refresh}>{m.apply}</Button></p>;
  if (!register) return error || <p role="status">{m.loading}</p>;
  const { totals, rows } = register;
  const dateLabel = (day: string) => formatDate(Date.parse(day + 'T12:00:00Z'), locale);
  return <section className="panel register-report" aria-label={m.summary}>
    <div className="archive-heading"><h2>{m.summary}</h2><p>{dateLabel(period.from)} – {dateLabel(period.until)}</p></div>
    <dl className="register-totals">
      {([[m.billed, totals.gross], [m.net, totals.net], [m.vat, totals.vat], [m.received, totals.received]] as const)
        .map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{money(value)}</dd></div>)}
    </dl>
    <p className="register-scope" data-testid="register-scope"><strong>{m.scope}:</strong> {registerScope(register.channels, locale)}</p>
    <p className="field-help">{m.description}</p>
    <div className="archive-actions register-exports">
      <Button disabled={downloading || failure === 'conflict'} onClick={() => void download('zip')}>{m.zip}</Button>
      <Button variant="secondary" disabled={downloading || failure === 'conflict'} onClick={() => void download('csv')}>{m.csv}</Button>
      {downloading && <span role="status">{m.preparing}</span>}
    </div>
    {error}
    {pdf && <RegisterPdf key={pdf.kind + pdf.id} row={pdf} close={() => setPdf(null)}/>}
    {rows.length ? <>
      <h3>{m.count} · {rows.length}</h3>
      <DataTable caption={m.table} rows={rows.slice(0, limit).map(row => ({ id: row.kind + row.id, row }))} columns={[
        { id: 'document', heading: m.document, render: ({row}) => <><button className="register-number" onClick={() => setPdf(row)}>{row.number}</button><small>{m[row.kind]} · {formatDate(row.issuedAt, locale)}</small>{row.invoiceNumber && <small>{m.invoiceRef} · {row.invoiceNumber}</small>}</> },
        { id: 'order', heading: m.order, render: ({row}) => <>{row.orderNumber}<small>{row.payer}</small></> },
        { id: 'pdf', heading: m.printed, numeric: true, render: ({row}) => <>{money(row.printed.gross)}<small>{m.net} {money(row.printed.net)} · {m.vat} {money(row.printed.vat)}</small></> },
        { id: 'effect', heading: m.effect, numeric: true, render: ({row}) => <strong>{money(row.effect.gross)}</strong> },
        { id: 'payment', heading: m.payment, numeric: true, render: ({row}) => <>{money(row.received)}{row.source && <small>{m[row.source]}</small>}</> },
      ]}/>
      {limit < rows.length && <Button variant="secondary" onClick={() => setLimit(n => n + 25)}>{m.more}</Button>}
    </> : <p role="status">{m.empty}</p>}
  </section>;
}

export function AccountingRegisterWorkspace() {
  const { locale } = useLocalization(), m = registerText[locale];
  const [draft, setDraft] = useState(currentMonth);
  const [selection, setSelection] = useState({ period: draft, run: 0 });
  const [invalid, setInvalid] = useState(false);
  const applied = draft.from === selection.period.from && draft.until === selection.period.until;
  function apply() {
    if (!draft.from || !draft.until || draft.from > draft.until || draft.from < '2000-01-01' || draft.until > '2199-12-31') {
      setInvalid(true); return;
    }
    setInvalid(false);
    setSelection(previous => ({ period: { ...draft }, run: previous.run + 1 }));
  }
  return <div className="accounting-register">
    <form noValidate className="panel archive-filter register-period" aria-label={m.period} onSubmit={event => { event.preventDefault(); apply(); }}>
      <label>{m.from}<TextInput type="date" required value={draft.from} onChange={event => { setInvalid(false); setDraft({ ...draft, from: event.target.value }); }}/></label>
      <label>{m.until}<TextInput type="date" required value={draft.until} onChange={event => { setInvalid(false); setDraft({ ...draft, until: event.target.value }); }}/></label>
      <Button type="submit">{m.apply}</Button>
      <p className="field-help">{m.berlin}</p>
      {invalid && <p role="alert">{m.invalid}</p>}
    </form>
    {applied && !invalid && <PeriodReport key={selection.run} period={selection.period} refresh={apply}/>}
  </div>;
}
