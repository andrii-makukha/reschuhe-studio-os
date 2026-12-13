"use client";
import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Button, Dialog, FormField, PageHeader, Select, TextInput } from '@/components/ui/controls';
import { CustomerWorkspaceLink as Link } from '@/customer-workspace/customer-workspace-link';
import { useLocalization } from '@/localization/localization-provider';
import { useEnterMotion } from '@/motion/use-enter-motion';
import { useStaffAccess } from '@/staff-access/access-provider';
import { invalidateBusinessPrivacy } from '@/staff-access/access-events';
import { useWorkspace } from '@/workspaces/workspace-provider';
import { berlinDate } from './berlin-calendar';
import { movePeriod, sheetDate, sheetDuration, sheetStamp, sheetTime, type PeriodKind, type SheetMember, type TimesheetView } from './timesheet-contract';
import { timesheetText } from './timesheet-text';
import { markText, planText } from './timesheet-marks';
import type { HoursRow } from './control-contract';
import './shifts.css';

type Send = (body:object, signal:AbortSignal, pdf?:boolean)=>Promise<Response>;
function useTransport() {
  const {session,refresh}=useStaffAccess(), csrf=session?.csrfToken;
  return useCallback<Send>(async(body,signal,pdf=false)=>{
    const r=await fetch('/api/shifts/timesheets'+(pdf?'/pdf':''),{method:'POST',signal,cache:'no-store',credentials:'same-origin',
      headers:{'Content-Type':'application/json','X-CSRF-Token':csrf!},body:JSON.stringify(body)});
    if ([401,403,503].includes(r.status)) {
      invalidateBusinessPrivacy(r.status===401?'UNAUTHENTICATED':r.status===403?'FORBIDDEN':'STORAGE_UNAVAILABLE');
      void refresh();throw Error('PRIVATE');
    }
    if (!r.ok) throw Error(r.status===409?'CONFLICT':'UNAVAILABLE');
    return r;
  },[csrf,refresh]);
}
function PeriodBody({kind,anchor,employee,send,canReview}:{kind:PeriodKind;anchor:string;employee:string;send:Send;canReview:boolean}) {
  const {locale}=useLocalization(),m=timesheetText[locale];
  const [view,setView]=useState<TimesheetView|null>(null),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
  const [revision,reload]=useState(0),[confirm,setConfirm]=useState<TimesheetView|null>(null);
  const lifetime=useRef<AbortController|null>(null),mutating=useRef(false);
  const region=useRef<HTMLDivElement>(null);
  useEnterMotion(region,'panel',!!view);
  useEffect(()=>{const c=new AbortController();lifetime.current=c;return()=>c.abort();},[]);
  useEffect(()=>{
    const c=new AbortController();let reading=false;
    async function load() {
      if(reading||document.hidden||c.signal.aborted) return;
      reading=true;
      try {
        const r=await send({action:'view',employee,kind,anchor},c.signal);
        const {data}=await r.json();
        if(!c.signal.aborted) setView(data);
      } catch {
        if(!c.signal.aborted) {setView(null);setNotice('error');}
      } finally {reading=false;}
    }
    void load();const timer=window.setInterval(load,30000);
    window.addEventListener('focus',load);document.addEventListener('visibilitychange',load);
    return ()=>{c.abort();clearInterval(timer);window.removeEventListener('focus',load);document.removeEventListener('visibilitychange',load);};
  },[employee,kind,anchor,send,revision]);
  async function act(action:'approve'|'archive'|'draft',source:TimesheetView,version?:number) {
    const signal=lifetime.current?.signal;
    if(!signal || signal.aborted || mutating.current) return;
    mutating.current=true;setBusy(true);setNotice('');setConfirm(null);
    try {
      const q={action,kind,anchor,employee};
      if(action==='approve') {
        await send({...q,version:source.history[0]?.version??0,digest:source.digest},signal);
        if(!signal.aborted) reload(i=>i+1);
      } else {
        const fields=action==='archive'?{version}:{asOf:source.observedAt,digest:source.digest};
        const result=await send({...q,locale,...fields},signal,true);
        const blob=await result.blob();
        if(signal.aborted) return;
        if(blob.type!=='application/pdf') throw Error('UNAVAILABLE');
        const url=URL.createObjectURL(blob),a=document.createElement('a');
        a.href=url;a.download=result.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1]??'ReSchuhe.pdf';
        document.body.append(a);a.click();a.remove();window.setTimeout(()=>URL.revokeObjectURL(url),1000);
      }
    } catch(error) {
      if(!signal.aborted) {setNotice(error instanceof Error && error.message==='CONFLICT'?'stale':'error');reload(i=>i+1);}
    } finally {if(!signal.aborted){setBusy(false);mutating.current=false;}}
  }
  const feedback=notice&&<div className="inline-notice" role="status">{notice==='stale'?m.stale:m.fail} <Button variant="ghost" onClick={()=>{setNotice('');reload(i=>i+1);}}>{m.refresh}</Button></div>;
  if(!view) return feedback||<p role="status">{m.loading}</p>;
  const latest=view.history[0],approved=view.status==='approved',today=berlinDate(view.observedAt);
  return <div className="ts-body" ref={region} data-testid="ts-body">
    <section className="panel ts-summary">
      <div className="ts-caption"><p className="eyebrow">{view.employee.name}</p><Badge tone={approved?'success':view.status==='blocked'||view.status==='changed'?'warning':'neutral'}>{m[view.status]}</Badge></div>
      <h2>{sheetDate(view.first,locale)} – {sheetDate(view.last,locale)}</h2>
      <dl className="shift-measures ts-totals"><div><dt>{m.work}</dt><dd data-testid="ts-work">{sheetDuration(view.workMs)}</dd></div>
        <div><dt>{m.pause}</dt><dd data-testid="ts-break">{sheetDuration(view.breakMs)}</dd></div>
        <div><dt>{m.workDays}</dt><dd>{view.days.filter(d=>d.workMs>0).length}</dd></div></dl>
      {view.control&&<div className="ts-control" data-testid="ts-control"><h3>{m.controlTitle}</h3>
        <dl className="ts-control-totals"><div><dt>{m.planned}</dt><dd>{sheetDuration(view.control.plannedMs,false)}</dd></div>
          <div><dt>{m.approvedOt}</dt><dd>{sheetDuration(view.control.approvedMs,false)}</dd></div>
          <div><dt>{m.rejectedOt}</dt><dd>{sheetDuration(view.control.rejectedMs,false)}</dd></div>
          <div><dt>{m.pendingOt}</dt><dd>{sheetDuration(view.control.pendingMs,false)}</dd></div></dl>
        {view.control.plans.map((plan,index)=><p key={index} className="muted" data-testid="ts-plan">{planText(plan,locale)}</p>)}
        {view.control.marks.length>0&&<ul>{view.control.marks.map((mark,index)=><li key={index} data-kind={mark.kind} data-status={mark.status??undefined}>{sheetDate(mark.date,locale,true)} · {markText(mark,locale)}</li>)}</ul>}</div>}
      {view.openSince!==null&&<p className="ts-blocker">{m.openFrom} {sheetStamp(view.openSince,locale)}</p>}
      {view.pending.length>0&&<div className="ts-blocker"><strong>{m.pending} · {view.pending.length}</strong><ul>{view.pending.map(p=><li key={p.id}>#{p.id} · {m[p.type]} · {sheetDate(p.date,locale)}</li>)}</ul></div>}
      {view.control&&view.control.pendingCases.length>0&&<div className="ts-blocker" data-testid="ts-pending-overtime"><strong>{m.pendingOvertime} · {view.control.pendingCases.length}</strong>
        <p>{m.overtimeWait}</p><ul>{view.control.pendingCases.map(item=><li key={item.id}>{sheetDate(item.date,locale,true)}{canReview&&<> · <Link href={'/shifts#overtime-'+item.id}>{m.openRequest}</Link></>}</li>)}</ul></div>}
      {view.status==='blocked'&&(view.openSince!==null||view.pending.length>0)&&<p>{m.wait}</p>}{!view.ended&&<p>{m.currentWait}</p>}
      {view.lastCorrection&&<p className="muted">{m.corrected} #{view.lastCorrection.id} · {sheetStamp(view.lastCorrection.at,locale)}<br/>{m.requestedBy} {view.lastCorrection.requester} · {m.checkedBy} {view.lastCorrection.name}</p>}
      {approved&&latest&&<p>{m.reviewer} · {latest.reviewer} · {sheetStamp(latest.at,locale)} · {m.version} {latest.version}</p>}
      <div className="shift-actions">{canReview&&!approved&&<Button disabled={busy||!(view.status==='ready'||view.status==='changed')} onClick={()=>setConfirm(view)}>{m.approve}</Button>}
        <Button variant={approved?'primary':'secondary'} disabled={busy} onClick={()=>void act(approved?'archive':'draft',view,latest?.version)}>{approved?m.download:m.draftPdf}</Button>
        <Button variant="ghost" disabled={busy} onClick={()=>reload(i=>i+1)}>{m.refresh}</Button></div>{feedback}
    </section>
    <section className="panel ts-journal"><div className="section-heading"><h2>{m.days}</h2><span className="muted">{m.zone}</span></div>
      <table><thead><tr><th scope="col">{m.date}</th><th scope="col">{m.work}</th><th scope="col">{m.pause}</th></tr></thead>
        <tbody>{view.days.map(day=><tr key={day.date} data-date={day.date}><th scope="row">
          {day.intervals.length?<details><summary>{sheetDate(day.date,locale,true)}</summary><ul>{day.intervals.map((i,index)=><li key={index}><strong>{i.state==='working'?m.work:m.pause}</strong><span>{sheetTime(i.from,locale)} – {berlinDate(i.from)!==berlinDate(i.to)?sheetDate(berlinDate(i.to),locale)+' ':''}{sheetTime(i.to,locale)}{i.open?' · '+m.ongoing:''}</span></li>)}</ul></details>:
          <>{sheetDate(day.date,locale,true)}<small>{day.date>today?m.future:m.empty}</small></>}
          {day.open&&<small>{m.open}</small>}{day.pending.length>0&&<small>{m.pending} · {day.pending.map(id=>'#'+id).join(', ')}</small>}</th>
          <td>{sheetDuration(day.workMs)}</td><td>{sheetDuration(day.breakMs)}</td></tr>)}</tbody>
      </table>
    </section>
    {view.history.length>0&&<section className="panel ts-history"><h2>{m.issued}</h2><ol>{view.history.map(h=><li key={h.version}><div><strong>{m.version} {h.version}</strong><span>{h.reviewer} · {sheetStamp(h.at,locale)}</span></div><Button variant="secondary" disabled={busy} aria-label={m.download+' · '+m.version+' '+h.version} onClick={()=>void act('archive',view,h.version)}>PDF ↓</Button></li>)}</ol></section>}
    <Dialog open={!!confirm} onClose={()=>setConfirm(null)} title={m.confirm} closeLabel={m.close}>{confirm&&<><p>{confirm.employee.name} · {sheetDate(confirm.first,locale)} – {sheetDate(confirm.last,locale)}</p><p>{m.work} <strong>{sheetDuration(confirm.workMs)}</strong> · {m.pause} <strong>{sheetDuration(confirm.breakMs)}</strong></p>
      <p>{m.confirmText}</p><div className="shift-actions"><Button onClick={()=>void act('approve',confirm)}>{m.confirm}</Button><Button variant="secondary" onClick={()=>setConfirm(null)}>{m.cancel}</Button></div></>}</Dialog>
  </div>;
}
function Sheet({self,team,canReview}:{self:string;team:boolean;canReview:boolean}) {
  const {locale}=useLocalization(),m=timesheetText[locale], send=useTransport();
  const [today]=useState(()=>berlinDate(Date.now())),[anchor,setAnchor]=useState(today);
  const [kind,setKind]=useState<PeriodKind>('week'),[employee,setEmployee]=useState(self);
  const [members,setMembers]=useState<SheetMember[]|null>(null),[listError,setListError]=useState(false),[retry,setRetry]=useState(0);
  useEffect(()=>{
    if(!team) return;
    const c=new AbortController();
    void send({action:'members'},c.signal).then(r=>r.json()).then(v=>{if(!c.signal.aborted){setMembers(v.data);setListError(false);}})
      .catch(()=>{if(!c.signal.aborted)setListError(true);});
    return ()=>c.abort();
  },[team,send,retry]);
  const next=movePeriod(anchor,kind,1);
  const weekday=(new Date(anchor+'T12:00Z').getUTCDay()+6)%7;
  const nextStart=kind==='month'?next:new Date(Date.parse(anchor+'T12:00Z')+(7-weekday)*86400000).toISOString().slice(0,10);
  return <><PageHeader title={m.title} action={<Link href="/shifts" className="shift-link">← {m.journal}</Link>}/>
    <section className="panel ts-toolbar" aria-label={m.range}>
      <div className="ts-switch" role="group" aria-label={m.range}>{(['week','month'] as const).map(k=><button type="button" key={k} aria-pressed={kind===k} onClick={()=>setKind(k)}>{m[k]}</button>)}</div>
      {team&&<FormField label={m.employee}>{id=><Select id={id} value={employee} disabled={!members} onChange={e=>setEmployee(e.target.value)}>{members?.map(p=><option key={p.id} value={p.id}>{p.name}{!p.active?' · '+m.inactive:''}</option>)}</Select>}</FormField>}
      <FormField label={m.anchor}>{id=><TextInput id={id} type="date" min="2000-01-01" max={today} value={anchor} onChange={e=>{if(e.target.value&&e.target.validity.valid)setAnchor(e.target.value);}}/>}</FormField>
      <div className="ts-nav"><Button variant="secondary" aria-label={m.previous} disabled={movePeriod(anchor,kind,-1)<'2000-01-01'} onClick={()=>setAnchor(movePeriod(anchor,kind,-1))}>←</Button>
        <Button variant="ghost" onClick={()=>setAnchor(berlinDate(Date.now()))}>{m.today}</Button>
        <Button variant="secondary" aria-label={m.next} disabled={nextStart>today} onClick={()=>setAnchor(next>today?today:next)}>→</Button></div>
      {listError&&<p role="status">{m.fail} <Button variant="ghost" onClick={()=>setRetry(n=>n+1)}>{m.refresh}</Button></p>}
    </section><PeriodBody key={[kind,employee,anchor].join('/')} {...{kind,anchor,employee,send,canReview}}/>
    {canReview&&<Hours key={kind+anchor} kind={kind} anchor={anchor} send={send}/>}</>;
}
/** F74 §3.6: the leadership's hours by employee for the same period: plan, fact, overtime approved, not approved, pending. No money. */
function Hours({kind,anchor,send}:{kind:PeriodKind;anchor:string;send:Send}) {
  const {locale}=useLocalization(),m=timesheetText[locale];
  const [rows,setRows]=useState<HoursRow[]|null>(null),[failed,setFailed]=useState(false);
  useEffect(()=>{
    const c=new AbortController();
    void send({action:'hours',kind,anchor},c.signal).then(r=>r.json()).then(v=>{if(!c.signal.aborted)setRows(v.data);}).catch(()=>{if(!c.signal.aborted)setFailed(true);});
    return ()=>c.abort();
  },[kind,anchor,send]);
  const d=(ms:number)=>sheetDuration(ms,false);
  return <section className="panel ts-hours" data-testid="ts-hours" aria-labelledby="ts-hours-title"><div className="section-heading"><h2 id="ts-hours-title">{m.hoursTitle}</h2><span className="muted">{m.hoursHelp}</span></div>
    {failed?<p role="status">{m.fail}</p>:!rows?<p role="status">{m.loading}</p>:
    <table><thead><tr><th scope="col">{m.name}</th><th scope="col">{m.planned}</th><th scope="col">{m.actual}</th><th scope="col">{m.approvedOt}</th><th scope="col">{m.rejectedOt}</th><th scope="col">{m.pendingOt}</th><th scope="col">{m.status}</th></tr></thead>
      <tbody>{rows.map(row=><tr key={row.id}><th scope="row">{row.name}</th><td>{row.plannedMs===null?<span aria-label={m.noPlan} title={m.noPlan}>—</span>:d(row.plannedMs)}</td><td>{d(row.workMs)}</td><td>{d(row.approvedMs)}</td><td>{d(row.rejectedMs)}</td><td>{d(row.pendingMs)}</td><td>{m[row.status as keyof typeof m]??row.status}</td></tr>)}</tbody></table>}
  </section>;
}
export function TimesheetWorkspace() {
  const {enabled}=useWorkspace(),{locale,messages}=useLocalization(), {session,hasPermission,transportSuspended}=useStaffAccess();
  if(enabled) return <><PageHeader title={timesheetText[locale].title}/><p className="panel">{messages.shDemo}</p></>;
  if(!session||transportSuspended) return null;
  return <Sheet key={session.contextId} self={session.employee.id} team={hasPermission('shifts:team')} canReview={hasPermission('shifts:review')}/>;
}
