"use client";
import Link from 'next/link';
import type {DefectSelection} from '@/order-workspace/defect-location';
import {DefectLocationFields} from '@/order-workspace/defect-location-fields';
import {validShelf,type Shelf} from './pickup-contract';
import { useId,useState } from 'react';
import { Badge, Button, Checkbox, Dialog, FormField, TextInput } from '@/components/ui/controls';
import { useLocalization } from '@/localization/localization-provider';
import { formatDate, formatPairQuantity, formatPieceQuantity } from '@/localization/formatting';
import { useResponsibility } from '@/processing/responsibility-provider';
import { useStaffAccess } from '@/staff-access/access-provider';
import { usePickupRead } from './use-pickup-read';
import type { AftercareClaim, AftercareCommand, AftercareView, VisitReference } from './aftercare-contract';
import type { PickupLot, PickupOrder } from './pickup-contract';

type Form = {kind:'visit'|'claim'|'close'; claim:AftercareClaim|null; expectedCount:number; latestTag:string};
type Scope = {order:PickupOrder;lot:PickupLot};

export function VisitLink({visit,label}:{visit:VisitReference;label:string}) {
  return <Link className="record-link" href={'/orders/'+visit.orderId}>{label} · {visit.number}</Link>;
}

function AftercareDialog({order,lot,view,form,close}:Scope & {view:AftercareView;form:Form;close:()=>void}){
  const {messages:m,locale}=useLocalization();
  const {send,retry,feedback,pickupIntent}=useResponsibility();
  const [text,setText]=useState(''),[quantity,setQuantity]=useState('1'),[verified,setVerified]=useState(false);
  const [submitted,setSubmitted]=useState<string|null>(null);
  const isVisit=form.kind==='visit',isClaim=form.kind==='claim';
  const [shelf,setShelf]=useState('');
  const [location,setLocation]=useState<DefectSelection>({defectZone:'',defectSide:''});
  const shelfList=useId();
  const directory=usePickupRead<Shelf[]>(isVisit?{action:'pickup-locations',query:shelf}:null,{delay:80});
  const own=!!submitted && pickupIntent?.commandId===submitted;
  const waiting=feedback==='pending'||feedback==='unknown';
  const ownError=own&&feedback!=='pending'&&feedback!=='done'?feedback:null;
  const validQuantity=/^[1-9]\d*$/.test(quantity)&&Number(quantity)<=lot.quantity;
  const currentClaim=form.claim && (view.claims.find(c=>c.code===form.claim?.code)??form.claim);
  const claimUnavailable=!!currentClaim?.resolution||(isVisit&&!!currentClaim?.visit);
  const disabled=waiting||claimUnavailable||(isVisit?(!verified||!text.trim()||!validShelf(shelf)||Boolean(location.defectZone&&!location.defectSide)||!view.account.active||!!view.asset?.inStudio):!text.trim())||(isClaim&&!validQuantity);
  const title=isVisit?m.acVisit:isClaim?m.acClaim:m.acClose;
  const qty=(lot.unit==='pair'?formatPairQuantity:formatPieceQuantity)(lot.quantity,locale);

  async function confirm(){
    if(disabled)return;
    const commandId=crypto.randomUUID();
    const source={commandId,orderId:order.orderId,tag:lot.tag};
    let command:AftercareCommand;
    if(isVisit) command={...source,action:'aftercare-visit',latestTag:ownError==='conflict'&&view.asset?view.asset.latest.tag:form.latestTag,condition:text.trim(),shelf,...(location.defectZone&&location.defectSide?{defectZone:location.defectZone,defectSide:location.defectSide}:{}),verified:true,claim:form.claim?.code??null};
    else if(isClaim) command={...source,action:'aftercare-claim',reason:text.trim(),quantity:Number(quantity),
      expectedCount:ownError==='conflict'?view.claimCount:form.expectedCount};
    else command={...source,action:'aftercare-close',claim:form.claim!.code,outcome:text.trim()};
    setSubmitted(commandId);
    if(await send(command))close();
  }
  return <Dialog open onClose={close} title={title} closeLabel={m.close}>
    <div className="ac-facts"><strong>{view.account.number} · {view.account.name}</strong>
      <span>{order.number} · {view.handover} · {lot.tag}</span>
      <span>{view.asset?.number??qty}{form.claim&&' · '+form.claim.code}</span></div>
    {view.asset&&isVisit&&view.asset.latest.tag!==form.latestTag&&<p className="ac-visit">
      <VisitLink visit={view.asset.latest} label={view.asset.inStudio?m.acCurrent:m.acLatest}/> · {view.asset.latest.tag}
    </p>}
    {currentClaim?.resolution&&<p className="inline-notice">{m.acAlreadyClosed} {currentClaim.resolution.outcome}</p>}
    {isVisit&&currentClaim?.visit&&<p><VisitLink visit={currentClaim.visit} label={m.acRelatedVisit}/></p>}
    <form className="pu-dialog-form" onSubmit={e=>{e.preventDefault();void confirm();}}>
      {isVisit&&view.asset&&<><p>{view.asset.description}</p><p className="field-help">{view.asset.features.join(' · ')}</p>
        <FormField label={m.intakeShelf} help={m.intakeShelfHelp}>{(id,hint)=><TextInput id={id} aria-describedby={hint}
          data-testid="return-shelf" list={shelfList} autoComplete="off" maxLength={14} value={shelf} required disabled={waiting}
          onChange={e=>setShelf(e.target.value.trim().toUpperCase())}/>}</FormField>
        <datalist id={shelfList}>{directory.value?.map(row=><option key={row.code} value={row.code}>{row.name??row.code}</option>)}</datalist>
        <DefectLocationFields {...location} onChange={setLocation} disabled={waiting}/>
        <FormField label={m.acCondition}>{id=><TextInput id={id} required disabled={waiting} maxLength={1000} value={text} onChange={e=>setText(e.target.value)}/>}</FormField>
        <Checkbox label={m.acIdentity} checked={verified} required onChange={e=>setVerified(e.target.checked)}/>
        <p className="field-help">{m.acVisitInfo}</p></>}
      {isClaim&&lot.quantity>1&&<FormField label={m.acQuantity} help={qty}>{(id,hint)=><TextInput id={id} type="number" min={1} max={lot.quantity}
        step={1} required aria-describedby={hint} value={quantity} onChange={e=>setQuantity(e.target.value)}/>}</FormField>}
      {!isVisit&&<>{form.kind==='close'&&<blockquote className="ac-note">{form.claim?.reason}</blockquote>}
        <FormField label={isClaim?m.acReason:m.acOutcome}>{id=><textarea id={id} className="input ac-text" rows={3} required maxLength={1000}
          value={text} onChange={e=>setText(e.target.value)}/>}</FormField></>}
      {ownError&&<div role="status" className="inline-notice">{ownError==='unknown'?m.qUnknown:ownError==='activeVisit'?m.acBusy:
        ownError==='archived'?m.acArchived:ownError==='claimClosed'?m.acAlreadyClosed:ownError==='invalid'?m.qInvalid:ownError==='shelf'?m.puShelfMissing:m.acChanged}
        {ownError==='unknown'&&<Button variant="secondary" onClick={()=>void retry().then(saved=>{if(saved)close();})}>{m.retry}</Button>}
        {ownError==='conflict'&&isClaim&&view.claims[0]&&<p>{view.claims[0].code} · {view.claims[0].reason}</p>}
      </div>}
      <Button type="submit" disabled={disabled}>{isVisit?m.acReceive:isClaim?m.acCreate:m.acResolve}</Button>
    </form>
  </Dialog>;
}

export function AftercarePanel({order,lot}:Scope) {
  const {messages:m,locale}=useLocalization();
  const {hasPermission}=useStaffAccess(),{feedback,clear}=useResponsibility();
  const [pages,setPages]=useState<string[]>([]),[form,setForm]=useState<Form|null>(null);
  const before=pages.at(-1);
  const {value:view,error}=usePickupRead<AftercareView>({action:'aftercare-get',orderId:order.orderId,tag:lot.tag,...(before?{before}:{})},{poll:true});
  const busy=feedback==='pending'||feedback==='unknown';
  const qty=lot.unit==='pair'?formatPairQuantity:formatPieceQuantity;
  const date=(at:number)=>formatDate(at,locale,{dateStyle:'short',timeStyle:'short'});
  if(error)return <p role="alert">{m.queueTry}</p>;
  if(!view)return <p role="status">{m.stateLoading}</p>;
  const canVisit=!!view.asset&&!view.asset.inStudio&&view.account.active&&hasPermission('aftercare:open')&&hasPermission('pickup:place');
  function open(kind:Form['kind'],claim:AftercareClaim|null=null){
    if(!view||busy)return;
    clear();setForm({kind,claim,latestTag:view.asset?.latest.tag??'',expectedCount:view.claimCount});
  }
  return <section className="ac-panel" data-testid="aftercare-panel" aria-label={m.acTitle}>
    <div className="ac-heading"><h3>{m.acTitle}</h3><VisitLink label={m.acSource} visit={{orderId:order.orderId,number:order.number,tag:lot.tag}}/></div>
    <p className="ac-context">{view.account.number} · {view.account.name}</p>
    <p className="ac-identifiers">{[lot.asset,lot.tag,view.handover].filter(Boolean).join(' · ')}</p>
    {view.asset&&view.asset.latest.orderId!==order.orderId&&<p className="ac-visit">
      <VisitLink visit={view.asset.latest} label={view.asset.inStudio?m.acCurrent:m.acLatest}/> · {view.asset.latest.tag}
    </p>}
    {!view.asset&&<p className="field-help">{m.acGroup}</p>}
    {view.asset&&!view.account.active&&<p className="field-help">{m.acArchived}</p>}
    <div className="pu-actions">{canVisit&&<Button variant="secondary" disabled={busy} onClick={()=>open('visit')}>{m.acVisit}</Button>}
      {hasPermission('aftercare:open')&&<Button variant="secondary" disabled={busy} onClick={()=>open('claim')}>{m.acClaim}</Button>}</div>
    <h4>{m.acClaims} · {view.claimCount}</h4>
    {!view.claimCount&&<p className="field-help">{m.acNoCases}</p>}
    <ul className="ac-claims">{view.claims.map(claim=><li key={claim.code} data-claim={claim.code}>
      <div className="ac-heading"><strong>{claim.code} · {qty(claim.quantity,locale)}</strong>
        <Badge tone={claim.resolution?'success':'warning'}>{claim.resolution?m.acClosed:m.acOpen}</Badge></div>
      <p className="ac-note">{claim.reason}</p><small>{date(claim.openedAt)} · {claim.openedBy}</small>
      {claim.visit&&<p><VisitLink visit={claim.visit} label={m.acRelatedVisit}/> · {claim.visit.tag}</p>}
      {claim.resolution?<div className="ac-decision"><b>{m.acOutcome}</b><p className="ac-note">{claim.resolution.outcome}</p>
        <small>{date(claim.resolution.at)} · {claim.resolution.employee}</small></div>:<div className="pu-actions">
        {canVisit&&!claim.visit&&<Button variant="ghost" disabled={busy} onClick={()=>open('visit',claim)}>{m.acForClaim}</Button>}
        {hasPermission('aftercare:resolve')&&<Button variant="ghost" disabled={busy} onClick={()=>open('close',claim)}>{m.acClose}</Button>}
      </div>}</li>)}</ul>
    {(pages.length>0||view.nextBefore)&&<div className="pu-actions">{pages.length>0&&<Button variant="ghost" onClick={()=>setPages(p=>p.slice(0,-1))}>{m.acNewer}</Button>}
      {view.nextBefore&&<Button variant="ghost" onClick={()=>setPages([...pages,view.nextBefore!])}>{m.acOlder}</Button>}</div>}
    {form&&<AftercareDialog order={order} lot={lot} view={view} form={form} close={()=>setForm(null)}/>}
  </section>;
}
