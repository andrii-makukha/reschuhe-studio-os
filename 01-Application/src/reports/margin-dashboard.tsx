'use client';

import {useState, type FormEvent, type ReactNode} from 'react';
import {useDashboardRead} from '@/day-summary/use-day-summary';
import {useLocalization} from '@/localization/localization-provider';
import {MarginAnalysis, weekLabel} from './margin-analysis';
import {marginText} from './margin-text';
import type {MarginChannel, ServiceMarginReport} from './service-margin-contract';
import './service-margin.css';

type Comparison = {action:'compare'; channel:MarginChannel; week?:string; previousWeek?:string};
const dayMs = 86_400_000;
function monday(value:string) {
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(value+'T12:00:00Z');
  if(!Number.isFinite(d.getTime()) || d.toISOString().slice(0,10)!==value) return null;
  return new Date(d.getTime()-((d.getUTCDay()+6)%7)*dayMs).toISOString().slice(0,10);
}

export function MarginDashboard({demoAction}: {demoAction?:ReactNode}) {
  const {locale,messages}=useLocalization(),m=marginText[locale];
  const [input,setInput]=useState<Comparison>({action:'compare',channel:'all'});
  const [draft,setDraft]=useState<{a?:string;b?:string;channel?:MarginChannel}>({});
  const [invalid,setInvalid]=useState(false);
  const {summary:report,pending,failed,refresh}=useDashboardRead<ServiceMarginReport>('service-margin',input);
  const first=draft.a ?? input.previousWeek ?? report?.previousWeek.from ?? '';
  const second=draft.b ?? input.week ?? report?.currentWeek.from ?? '';
  const channel=draft.channel ?? input.channel;
  function apply(e:FormEvent) {
    e.preventDefault();
    const a=monday(first),b=monday(second);
    if(!a || !b || a>=b || a<'2000-01-01' || (report && b>report.latestWeek)){setInvalid(true);return;}
    setInvalid(false);setDraft({a,b});
    if(a===report?.previousWeek.from && b===report?.currentWeek.from && channel===report.channel){refresh();return;}
    setInput({action:'compare',channel,previousWeek:a,week:b});
  }
  return <section className="mg-board" data-testid="margin-board">
    <form className="mg-controls" aria-label={m.periods} onSubmit={apply}>
      <label>{m.weekA}<input type="date" required data-testid="margin-week-a" value={first} onChange={e=>{setDraft({...draft,a:e.target.value});setInvalid(false);}}/></label>
      <label>{m.weekB}<input type="date" required data-testid="margin-week-b" value={second} onChange={e=>{setDraft({...draft,b:e.target.value});setInvalid(false);}}/></label>
      <label>{m.channel}<select data-testid="margin-channel" value={channel} onChange={e=>setDraft({...draft,channel:e.target.value as MarginChannel})}>
        {(['all','private','club'] as const).map(k=><option key={k} value={k}>{m[k]}</option>)}
      </select></label>
      <button type="submit" className="mg-apply" data-testid="margin-apply" disabled={!report&&pending}>{m.apply} <span aria-hidden="true">→</span></button>
    </form>
    {invalid && <p className="mg-error" role="alert">{m.invalid}</p>}
    {report ? <>
      <p className="mg-period"><span>{weekLabel(report.previousWeek,locale)} <i aria-hidden="true">→</i> {weekLabel(report.currentWeek,locale)}</span>
        <span>{m.basis} · {m[report.channel]}</span></p>
      {report.services.length ? <MarginAnalysis key={report.previousWeek.from+'/'+report.currentWeek.from+'/'+report.channel} report={report} locale={locale}/> :
        <div className="mg-empty" data-testid="margin-empty"><h2>{messages.wkLiveTitle}</h2><p>{m.empty}</p>{demoAction}</div>}
      <footer className="mg-foot"><p>{m.formula}</p><p>{m.correction}</p></footer>
    </> : failed ? <p className="mg-error" role="alert">{m.failed} <button type="button" onClick={refresh}>{m.retry}</button></p> :
      <p className="mg-loading" role="status">{m.loading}</p>}
  </section>;
}
