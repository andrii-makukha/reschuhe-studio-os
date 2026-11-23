"use client";
import { useState } from 'react';
import { Button, Dialog, FormField, TextInput } from '@/components/ui/controls';
import { formatDate } from '@/localization/formatting';
import { useLocalization } from '@/localization/localization-provider';
import { useStaffAccess } from '@/staff-access/access-provider';
import { useResponsibility } from './responsibility-provider';
import type { WorkReview, WorkReviewDecision, WorkReviewStep } from './queue-contract';

export function ReviewSteps({steps}:{steps:WorkReviewStep[]}) {
  const {messages:m,locale}=useLocalization();
  const labels={stopped:m.reviewReason,'await-client':m.reviewClient,release:m.reviewReleased};
  return <ol className="queue-history">{steps.map(step=><li key={step.kind}>
    <strong>{labels[step.kind]}</strong><p>{step.note}</p>
    <small>{step.actor} · {formatDate(step.at,locale,{dateStyle:'short',timeStyle:'short'})}</small>
  </li>)}</ol>;
}
export function WorkReviewCard({lotId,review,service}:{lotId:string;review:WorkReview;service:string}) {
  const {messages:m}=useLocalization(),{hasPermission}=useStaffAccess(),{send,feedback}=useResponsibility();
  const [decision,setDecision]=useState<WorkReviewDecision|null>(null);
  const [note,setNote]=useState('');
  const pending=review.kind!=='release';
  const waiting=review.kind==='await-client';
  const releaseLabel=waiting?m.reviewConsent:m.reviewRelease;
  const busy=feedback==='pending'||feedback==='unknown';
  return <section className="review-card" data-pending={pending} aria-label={m.reviewTitle}>
    <h4>{pending?(waiting?m.reviewClient:m.reviewPending):m.reviewReleased}</h4>
    <p>{service}</p><ReviewSteps steps={review.steps}/>
    {pending&&!review.requestedByMe&&hasPermission('processing:review-stop')&&<div className="queue-actions">
      <Button disabled={busy} onClick={()=>setDecision('release')}>{releaseLabel}</Button>
      {!waiting&&<Button variant="secondary" disabled={busy} onClick={()=>setDecision('await-client')}>{m.reviewAskClient}</Button>}
    </div>}
    {decision&&<Dialog open title={decision==='release'?releaseLabel:m.reviewAskClient} closeLabel={m.close}
      onClose={()=>{setDecision(null);setNote('');}}>
      <form onSubmit={event=>{
        event.preventDefault();
        if(!note.trim()||busy)return;
        void send({action:'decide-stop',lotId,reviewId:review.id,decision,note:note.trim(),commandId:crypto.randomUUID()});
        setDecision(null);setNote('');
      }}>
        <FormField label={decision==='await-client'?m.reviewClientQuestion:waiting?m.reviewConsentNote:m.reviewInstruction}>
          {id=><TextInput id={id} required maxLength={400} value={note} onChange={event=>setNote(event.target.value)}/>}
        </FormField>
        <Button type="submit" disabled={!note.trim()||busy}>{m.qConfirm}</Button>
      </form>
    </Dialog>}
  </section>;
}
