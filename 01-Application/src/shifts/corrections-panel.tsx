"use client";
import { Fragment, useState } from 'react';
import { Button } from '@/components/ui/controls';
import { useLocalization } from '@/localization/localization-provider';
import { useStaffAccess } from '@/staff-access/access-provider';
import { useCorrections, type CorrectionQuery } from './correction-client';
import { correctionNotice, RequestCorrection, ReviewCorrection, timestamp, type EditShift } from './correction-forms';
import { RequestAmendment } from './amendment-form';
import type { ShiftCorrection } from './corrections-contract';

export function CorrectionsPanel({targets,active,reload}:{targets:EditShift[];active:boolean;reload:()=>void}) {
  const {messages:m,locale}=useLocalization(),{hasPermission}=useStaffAccess();
  const canReview=hasPermission('shifts:review');
  const [scope,setScope]=useState<CorrectionQuery>(canReview?'team':'mine'),[history,setHistory]=useState(false),[cursor,setCursor]=useState<number|null>(null);
  const client=useCorrections(scope,history,cursor,reload);
  const [selection,setSelection]=useState<EditShift|null>(null),[detail,setDetail]=useState<ShiftCorrection|null>(null);
  const [edit,setEdit]=useState<EditShift|null>(null);
  const close=()=>{setSelection(null);setEdit(null);setDetail(null);};
  const ready=!client.busy&&client.notice!=='UNKNOWN';
  function changeScope(next:CorrectionQuery){setScope(next);setCursor(null);}
  return <section className="panel shift-corrections" data-testid="shift-corrections"><h2>{m.cxTitle}</h2>
    <div className="shift-actions">{active&&targets.map(target=><Fragment key={(target.employee??'self')+target.shift.first}><Button variant="secondary"
      disabled={!ready} onClick={()=>{client.clear();setSelection(target);}}>
      {target.employee?m.cxFixInactive+' · '+target.name:m.cxRequest} · {timestamp(target.shift.start,locale)}</Button>
      <Button variant="secondary" disabled={!ready} onClick={()=>{client.clear();setEdit(target);}}>{m.amCorrect} · {target.employee?target.name+' · ':''}{timestamp(target.shift.start,locale)}</Button></Fragment>)}</div>
    <div className="shift-actions">
      {canReview&&<div role="group" aria-label={m.cxChoose}><Button variant="ghost" aria-pressed={scope==='team'} onClick={()=>changeScope('team')}>{m.cxTeam}</Button>
        <Button variant="ghost" aria-pressed={scope==='mine'} onClick={()=>changeScope('mine')}>{m.cxMine}</Button></div>}
      <div role="group" aria-label={m.cxTitle}>{[false,true].map(decided=><Button key={String(decided)} variant="ghost" aria-pressed={history===decided}
        onClick={()=>{setHistory(decided);setCursor(null);}}>{decided?m.cxHistory:m.cxPending}</Button>)}</div></div>
    {!selection&&!edit&&!detail&&<div role="status">{client.notice&&correctionNotice(client.notice,m)}
      {client.notice==='UNKNOWN'&&<Button variant="secondary" disabled={client.busy} onClick={()=>void client.retry()}>{m.cxRetry}</Button>}</div>}
    {!client.page?<p role="status">{m.shLoading}</p>:client.page.items.length?<ul className="shift-cases">{client.page.items.map(row=><li key={row.id}>
      <div><strong>{row.employee}</strong> · {row.amendment?(row.amendment.edit.kind==='arrival'?m.amArrival:row.amendment.edit.kind==='remove-break'?m.amRemove:row.amendment.edit.index===null?m.amNewBreak:m.amEditBreak):timestamp(row.proposedEnd,locale)}<p>{row.reason}</p></div>
      <Button variant="secondary" disabled={!ready} onClick={()=>{client.clear();setDetail(row);}}>
        {row.status==='pending'?m.cxReview:row.status==='approved'?m.cxApproved:m.cxRejected}</Button></li>)}</ul>:<p className="muted">{m.cxEmpty}</p>}
    <div className="shift-actions">{cursor&&<Button variant="ghost" onClick={()=>setCursor(null)}>{m.cxNewest}</Button>}
      {client.page?.next&&<Button variant="ghost" onClick={()=>setCursor(client.page!.next)}>{m.cxMore}</Button>}</div>
    {selection&&<RequestCorrection selection={selection} client={client} close={close}/>}
    {edit&&<RequestAmendment selection={edit} client={client} close={close}/>}
    {detail&&<ReviewCorrection row={detail} canReview={canReview} client={client} close={close}/>}
  </section>;
}
