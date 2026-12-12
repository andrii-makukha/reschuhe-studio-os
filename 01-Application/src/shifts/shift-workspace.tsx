"use client";
import { useEffect, useRef, useState } from 'react';
import { CustomerWorkspaceLink as Link } from '@/customer-workspace/customer-workspace-link';
import { Button, Dialog, FormField, PageHeader, TextInput } from '@/components/ui/controls';
import { useLocalization } from '@/localization/localization-provider';
import { useEnterMotion } from '@/motion/use-enter-motion';
import { useWorkspace } from '@/workspaces/workspace-provider';
import { useStaffAccess } from '@/staff-access/access-provider';
import { useShiftClock } from './use-shift-clock';
import { generalCategories, type ShiftState, type ShiftView } from './shift-contract';
import { CorrectionsPanel } from './corrections-panel';
import { useRouter, useSearchParams } from 'next/navigation';
import { ShiftAttention } from './shift-attention';
import { ReviewPanel } from './review-panel';
import { berlinClock } from './shift-control-bar';
import type { ArbzgIssue, OvertimeStatus } from './control-contract';
import './shifts.css';

import { sheetDuration as duration } from './timesheet-contract';
function useTicker(received:number,active:boolean) {
  const [sample,setSample]=useState(0);
  useEffect(()=>{
    if(!active)return;
    const tick=()=>{if(!document.hidden)setSample(performance.now());};
    const t=window.setInterval(tick,1000);document.addEventListener('visibilitychange',tick);
    return()=>{clearInterval(t);document.removeEventListener('visibilitychange',tick);};
  },[active]);
  return active?Math.max(0,sample-received):0;
}
const generalLabel={reception:'gwReception',cleaning:'gwCleaning',preparation:'gwPreparation',other:'gwOther'} as const;
function DayLog({day,today,selected,loading,select}:{day:ShiftView['day'];today:string;selected:string;loading:boolean;select:(d:string)=>void}) {
  const {messages:m,locale}=useLocalization(),ref=useRef<HTMLDivElement>(null);
  const dayEnd=new Intl.DateTimeFormat(locale,{day:'2-digit',month:'2-digit',timeZone:'Europe/Berlin'});
  const fmt=new Intl.DateTimeFormat(locale,{timeZone:'Europe/Berlin',hour:'2-digit',minute:'2-digit',timeZoneName:'shortOffset',hourCycle:'h23'});
  useEnterMotion(ref,'panel');
  return <section className="panel shift-day"><div className="section-heading"><h2>{m.shLedger}</h2>
    <div className="shift-date"><FormField label={m.shDate}>{id=><TextInput id={id} type="date" min="2000-01-01" max={today} value={selected} onChange={e=>{const v=e.target.value;if(v&&e.target.validity.valid)select(v===today?'':v);}}/>}</FormField>
      {selected!==today&&<Button variant="ghost" onClick={()=>select('')}>{m.shToday}</Button>}</div></div>
    <div ref={ref} aria-busy={loading}>{loading?<p role="status">{m.shLoading}</p>:day.intervals.length?<><ol className="shift-intervals">{day.intervals.map((row,i)=><li key={i} data-kind={row.state}><span>{row.state==='working'?m.shWorkInterval:m.shPauseInterval}</span>
      <span>{fmt.format(row.from)} – {dayEnd.format(row.from)!==dayEnd.format(row.to)?dayEnd.format(row.to)+' ':''}{fmt.format(row.to)}{row.open?' · '+m.shOngoing:''}</span></li>)}</ol>
      <p className="shift-day-total">{m.shDayTotal}: <b>{duration(day.workMs)}</b> · {m.shPauseTime}: <b>{duration(day.breakMs)}</b></p>
      <dl className="shift-measures" data-testid="shift-day-breakdown">
        <div><dt>{m.shOrderTime}</dt><dd>{duration(day.orderMs,false)}</dd></div>
        {day.general.map(row=><div key={row.category}><dt>{m[generalLabel[row.category]]}</dt><dd>{duration(row.ms,false)}</dd></div>)}
        <div><dt>{m.shUnassignedTime}</dt><dd>{duration(day.workMs-day.orderMs-day.general.reduce((total,row)=>total+row.ms,0),false)}</dd></div>
      </dl></>:<p className="muted">{m.shNoDay}</p>}</div></section>;
}
function Clock() {
  const {messages:m,locale}=useLocalization(),{hasPermission,session}=useStaffAccess();
  const [date,setDate]=useState(''),[endVersion,setEndVersion]=useState<number|null>(null);
  const {view,dayLoading,reload,received,syncing,notice,busy,locked,record}=useShiftClock(date,hasPermission('shifts:team'));
  const elapsed=useTicker(received,!!view&&view.state!=='off');
  const stamp=(at:number)=>new Intl.DateTimeFormat(locale,{timeZone:'Europe/Berlin',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(at);
  const stateNames:Record<ShiftState,string>={working:m.shWorking,onBreak:m.shPaused,off:m.shOff};
  const feedback={saved:m.shSaved,unknown:m.shUnknown,clock:m.shClockError,conflict:m.shConflict,service:m.shActive};
  return <><PageHeader title={m.shTitle} description={m.shIntro}/>{!view?<p role="status">{m.shLoading}</p>:<>
    <Link href="/shifts/timesheet" className="shift-timesheet-link">{m.tsTitle} <span aria-hidden="true">→</span></Link>
    <section className="panel shift-clock" aria-label={m.shMine} data-state={view.state} data-testid="shift-clock">
      <div className="shift-clock-head"><div><p className="eyebrow">{m.shMine}</p><h2><i aria-hidden="true"/>{stateNames[view.state]}</h2></div>
        <div className="shift-stamp">{view.start===null?m.shFirst:<>{view.state==='off'?m.shLast:m.shFrom} · {stamp(view.start)}{view.state==='off'&&view.since!==null?' – '+stamp(view.since):''}</>}</div></div>
      {view.state!=='off'&&view.start!==null&&new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Berlin',year:'numeric',month:'2-digit',day:'2-digit'}).format(view.start)<view.today&&<p className="inline-notice">{m.shOlder}</p>}
      <ControlLine view={view}/>
      <dl className="shift-measures"><div><dt>{m.shWork}</dt><dd>{duration(view.workMs+(view.state==='working'?elapsed:0),false)}</dd></div><div><dt>{m.shPauseTime}</dt><dd>{duration(view.breakMs+(view.state==='onBreak'?elapsed:0),false)}</dd></div></dl>
      <div className="shift-actions">{view.state==='off'?<Button disabled={locked} onClick={()=>void record('start')}>{m.shStart}</Button>:<>
        <Button disabled={locked} onClick={()=>void record(view.state==='working'?'break':'resume')}>{view.state==='working'?m.shBreak:m.shResume}</Button>
        <Button variant="secondary" disabled={locked} onClick={()=>setEndVersion(view.version)}>{m.shEnd}</Button></>}
      {hasPermission('workspace:processing')&&<Link href="/processing" className="shift-link">{m.navProcessing} →</Link>}</div>
      {view.state==='working'&&<fieldset className="shift-general"><legend>{m.gwTitle}</legend>
        <div className="shift-actions">{generalCategories.map(category=><Button key={category}
          aria-pressed={view.general.category===category} disabled={locked || view.general.category===category}
          variant={view.general.category===category?'primary':'secondary'} onClick={()=>void record('general',undefined,category)}>
          {m[generalLabel[category]]}</Button>)}</div>
        {view.general.category&&<p><strong>{m[generalLabel[view.general.category]]}</strong> · {duration(view.observedAt-view.general.at+elapsed,false)}
          {' '}<Button variant="ghost" disabled={locked} onClick={()=>void record('general')}>{m.gwStop}</Button></p>}
      </fieldset>}
      <div className="shift-notice" role="status">{busy||syncing?m.qSaving:notice?feedback[notice]:null} {notice==='unknown'&&<Button variant="secondary" disabled={busy} onClick={()=>void record()}>{m.retry}</Button>}</div>
    </section>
    <ShiftAttention/>
    {view.team!==null&&<section className="panel shift-team" data-testid="shift-team"><div className="section-heading"><h2>{m.shTeam}</h2><span className="muted">{m.shUpdated} · {stamp(view.observedAt)}</span></div>
      {view.team.length?<ul>{view.team.map(member=><li key={member.id}><strong>{member.name}</strong><span>{stateNames[member.state]} · {m.shTeamSince} {stamp(member.since)}</span>{!member.active&&<em>{m.shTeamOff}</em>}</li>)}</ul>:<p className="muted">{m.shNoTeam}</p>}</section>}
    <DayLog day={view.day} today={view.today} selected={date||view.today} loading={dayLoading} select={setDate}/>
    {!dayLoading&&!!view.generalTeam?.length&&<section className="panel" data-testid="general-team">
      <h2>{m.gwTeam} · {view.day.date}</h2><ul>{view.generalTeam.map(row=>
        <li key={row.id+row.category}>{row.name} · {m[generalLabel[row.category]]} · {duration(row.ms,false)}</li>)}</ul>
    </section>}
    <CorrectionsPanel active={!dayLoading} reload={reload} targets={[
      ...view.day.shifts.map(shift=>({shift,date:view.day.date,name:session!.employee.displayName})),
      ...(view.team??[]).flatMap(member=>member.correctionTarget?[{shift:member.correctionTarget,date:view.today,name:member.name,employee:member.id}]:[])
    ]}/>
    {endVersion!==null&&<Dialog open title={m.shEnd} closeLabel={m.close} onClose={()=>setEndVersion(null)}><p>{m.shEndCheck}</p><div className="shift-actions">
      <Button onClick={()=>{setEndVersion(null);void record('end',endVersion);}} disabled={locked}>{m.shEnd}</Button><Button variant="secondary" onClick={()=>setEndVersion(null)}>{m.cancel}</Button></div></Dialog>}
  </>}</>;
}
const statusKey:Record<OvertimeStatus,'f74StatusPending'|'f74StatusApproved'|'f74StatusChanged'|'f74StatusRejected'>={pending:'f74StatusPending',approved:'f74StatusApproved',changed:'f74StatusChanged',rejected:'f74StatusRejected'};
const arbzgKey:Record<ArbzgIssue,'f74ArbzgBreak6'|'f74ArbzgBreak9'|'f74ArbzgDaily'>={'break-6':'f74ArbzgBreak6','break-9':'f74ArbzgBreak9',daily:'f74ArbzgDaily'};
/** F74: the plan of the shift, when it closes by itself, its overtime with status, and ArbZG notes for the day. */
function ControlLine({view}:{view:ShiftView}) {
  const {messages:m,locale}=useLocalization(),c=view.control;
  const plan=c.plan?.kind==='workday'&&c.plan.start!==null&&c.plan.end!==null?m.f74Plan.replace('{from}',berlinClock(c.plan.start,locale)).replace('{until}',berlinClock(c.plan.end,locale)):c.plan&&view.state!=='off'?m.f74PlanOff:null;
  return <div className="shift-control-line-plan" data-testid="shift-plan-line">
    {plan&&<p>{plan}{c.due&&view.state!=='off'&&<> · {m.f74ClosesAuto.replace('{time}',berlinClock(c.due.at,locale))}</>}</p>}
    {c.cases.length>0&&<><h3>{m.f74MyOvertime}</h3><ul className="shift-overtime-list" data-testid="my-overtime">{c.cases.map(item=><li key={item.id} data-status={item.status}>
      {berlinClock(item.from,locale)}–{berlinClock(item.decision?.until??item.until,locale)} · {item.origin==='early-start'?m.f74StatusEarly:item.origin==='off-hours'?m.f74OriginOffHours:m.f74OriginRequest} · {m[statusKey[item.status]]}
      {item.decision&&<> · {item.decision.by}{item.decision.comment&&<> · „{item.decision.comment}“</>}</>}</li>)}</ul></>}
    {c.arbzg.length>0&&<p className="inline-notice" data-testid="my-arbzg">{m.f74ArbzgMine.replace('{text}',c.arbzg.map(issue=>m[arbzgKey[issue]]).join('; '))}</p>}
  </div>;
}
function Review() {
  const params=useSearchParams(),router=useRouter(),value=params.get('review');
  const match=value?/^(week|month):(\d{4}-\d{2}-\d{2})$/.exec(value):null;
  if(!match)return null;
  return <ReviewPanel kind={match[1] as 'week'|'month'} start={match[2]!} onClose={()=>router.replace('/shifts')}/>;
}
export function ShiftWorkspace() {
  const {enabled}=useWorkspace(),{messages:m}=useLocalization();
  return enabled?<><PageHeader title={m.shTitle}/><section className="panel"><p>{m.shDemo}</p></section></>:<><Review/><Clock/></>;
}
