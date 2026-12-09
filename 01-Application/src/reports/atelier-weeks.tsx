"use client";
import { ChoiceMarker } from '@/atelier/choice-marker';
import { createElement, useState } from 'react';
import { useLocalization } from '@/localization/localization-provider';
import { formatCurrency } from '@/localization/formatting';
import { useWorkspace } from '@/workspaces/workspace-provider';
import { useOrderWorkspace } from '@/order-workspace/order-workspace-provider';
import { PageHeader, Button } from '@/components/ui/controls';
import { serviceKeys, week, type Channel, type Service } from './atelier-week-demo';
import '../motion/rolling-readout.js';
import { MarginDashboard } from './margin-dashboard';
import { useStaffAccess } from '@/staff-access/access-provider';

export function AtelierWeeks(){
 const {messages:m,locale}=useLocalization(),{enabled,setEnabled}=useWorkspace(),{requestGlobalNavigation}=useOrderWorkspace();
 const [service,choose]=useState<Service>('coat'),[channel,setChannel]=useState<Channel>('all');
 const {hasPermission}=useStaffAccess();
 // F58: in the example every block says plainly that these are not the studio's figures.
 const header=<PageHeader eyebrow={enabled?m.exampleNotStudio:m.navReports} title={m.wkTitle} description={enabled?m.wkDescription:undefined}/>;
 if(!enabled)return <>{header}{hasPermission('workspace:finance') && <MarginDashboard demoAction={<Button onClick={()=>requestGlobalNavigation(()=>setEnabled(true))}>{m.wkPreview}</Button>}/>}</>;
 const names={clean:m.wkClean,coat:m.wkCoat,tone:m.wkTone,leather:m.wkLeather};
 const reasons={clean:m.wkCleanReason,coat:m.wkCoatReason,tone:m.wkToneReason,leather:m.wkNoReturn};
 const dates=[0,1].map(i=>new Intl.DateTimeFormat(locale,{day:'numeric',month:'short',timeZone:'Europe/Berlin'}).formatRange(
  new Date(i?'2026-11-05T12:00:00Z':'2026-10-29T12:00:00Z'),new Date(i?'2026-11-11T12:00:00Z':'2026-11-04T12:00:00Z')));
 const rate=(n:number|null)=>n===null?'—':new Intl.NumberFormat(locale,{style:'percent',minimumFractionDigits:2,maximumFractionDigits:2}).format(n);
 const pts=(n:number|null)=>n===null?m.wkNoBase:new Intl.NumberFormat(locale,{minimumFractionDigits:2,maximumFractionDigits:2,signDisplay:'exceptZero'}).format(n*100)+' '+m.wkPoints;
 const delta=(a:number|null,b:number|null)=>a===null||b===null?null:b-a;
 const nums=(text:string)=>createElement('rs-readout',{lang:locale},text);
 const money=(value:number)=>formatCurrency(value/100,locale);
 const a=week(0,channel,service),b=week(1,channel,service),change=delta(a.rate,b.rate);
 const total=[week(0,channel),week(1,channel)] as const;
 return <>{header}<section className="atelier-weeks" data-testid="atelier-weeks">
  <div className="wk-toolbar"><strong>{m.wkCompare}</strong><label>{m.navOrders} <select value={channel} onChange={e=>setChannel(e.target.value as Channel)}>
    <option value="all">{m.filterAll}</option><option value="private">{m.wkPrivate}</option><option value="club">{m.wkClub}</option></select></label></div>
  <div className="wk-summary panel"><div><p className="wk-example" data-testid="example-label">{m.exampleNotStudio}</p><p className="atelier-edition">{dates.join(' → ')} · 2026</p><h2>{m.wkHeadline}</h2></div>
   <div><span>{m.wkAllServices}</span><strong>{nums(rate(total[0].rate))} → {nums(rate(total[1].rate))}</strong></div></div>
  <div className="wk-columns"><section className="panel wk-choices"><p className="wk-example" data-testid="example-label">{m.exampleNotStudio}</p><h2>{m.queueServices}</h2><ChoiceMarker value={service} label={m.queueServices}>{serviceKeys.map(k=>{
     const x=week(0,channel,k),y=week(1,channel,k);return <button type="button" key={k} aria-pressed={k===service} onClick={()=>choose(k)}>
      <b>{names[k]}</b><small>{rate(x.rate)} → {rate(y.rate)}</small><strong>{pts(delta(x.rate,y.rate))}</strong></button>;})}</ChoiceMarker></section>
   <section className="panel wk-detail"><p className="wk-example" data-testid="example-label">{m.exampleNotStudio}</p><header><h2 key={service} className="wk-enter-title">{names[service]}</h2><strong>{nums(pts(change))}</strong></header>
   {([a,b] as const).map((w,i)=><div className="wk-week" key={i}><p>{dates[i]}<b>{nums(rate(w.rate))} · {w.net?nums(money(w.margin)):'—'}</b></p>
    <div className="wk-bar" aria-hidden="true">{[w.margin,w.base,w.rework].map((n,k)=><i key={k} style={{width:(w.net?100*n/w.net:0)+'%'}}/>)}</div></div>)}
   <div className="wk-key">{[m.wkContribution,m.wkBase,m.wkRework].map(k=><span key={k}>{k}</span>)}</div>
   <details><summary>{m.wkLedger}</summary><div className="table-scroll"><table><thead><tr><th>{m.wkLedger}</th>{dates.map(d=><th key={d}>{d}</th>)}</tr></thead><tbody>
   {([['net',m.pricingNetTotal],['base',m.wkBase],['rework',m.wkRework],['margin',m.wkContribution]] as const).map(([k,name])=><tr key={k}><th scope="row">{name}</th>{[a,b].map((w,i)=><td key={i}>{w.net?money(w[k]):'—'}</td>)}</tr>)}</tbody></table></div></details></section></div>
  <section key={service+channel} className="wk-reason"><p className="eyebrow">{names[service]}</p><p className="wk-example" data-testid="example-label">{m.exampleNotStudio}</p><h2>{m.wkImpact}</h2><h3>{(a.rework||b.rework)?reasons[service]:m.wkNoReturn}</h3>
   {([a,b] as const).map((w,i)=><div key={i}><b>{dates[i]}</b><span>{w.net?money(w.rework):'—'}</span><small>{w.net?m.wkLabor+' '+money(w.labor)+' · '+m.wkMaterial+' '+money(w.material)+' · '+m.wkReview+' '+money(w.review):m.wkNoBase}</small></div>)}
  </section></section></>;
}
