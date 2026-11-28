import {useRef,useState} from 'react';
import {Button,FormField,Select} from '@/components/ui/controls';
import {useLocalization} from '@/localization/localization-provider';
import {formatNumber} from '@/localization/formatting';
import type {Locale} from '@/localization/messages';
import type {MailView} from './contract';
import {LetterPreview} from './letter-preview';
import {pickupLetter,pickupPhase,type PickupNotice} from './pickup-notice';
import {mailText} from './text';

type Props={view:MailView;notice:PickupNotice;orderId:string;busy:boolean;dispatch:(body:Record<string,unknown>)=>Promise<void>};
export function PickupCompose({view,notice,orderId,busy,dispatch}:Props) {
  const {locale}=useLocalization(),m=mailText[locale],phase=pickupPhase(notice.counts);
  const [language,setLanguage]=useState(notice.locale);
  const [address,setAddress]=useState(notice.recipient??(view.recipients.length===1?view.recipients[0]!.address:''));
  const command=useRef<{body:string;id:string}|null>(null);
  const prior=view.history.find(it=>it.kind==='readiness'),to=view.recipients.find(r=>r.address===address);
  const canPrepare=phase==='partial'||phase==='waiting';
  const sent=prior?.status==='accepted'||prior?.status==='checkedAccepted';
  const unresolved=prior?.status==='unknown'||prior?.status==='submitting';
  const letter=to?pickupLetter(language,to,view.orderNumber,notice.counts):null;
  function submit() {
    if(!to||!view.sender||!letter||busy||sent||unresolved)return;
    const body={action:'send-pickup',orderId,recipient:to.address,name:to.name,locale:language,
      sender:view.sender,snapshot:notice.snapshot,previous:prior?.id??null};
    const key=JSON.stringify(body);
    if(command.current?.body!==key)command.current={body:key,id:crypto.randomUUID()};
    void dispatch({...body,commandId:command.current.id});
  }
  return <section className="mail-stack" aria-label={m.pickup} data-testid="pickup-notification">
    <h3>{m.pickup}</h3>
    {notice.counts.map(c=><div key={c.unit} className="mail-pickup-counts" aria-label={c.unit==='pair'?m.pairs:m.pieces}>
      <strong>{c.unit==='pair'?m.pairs:m.pieces}</strong>
      <dl>{(['available','pending','issued','total'] as const).map(k=><div key={k}><dt>{m[k]}</dt><dd>{formatNumber(c[k],locale)}</dd></div>)}</dl>
    </div>)}
    <p role="status">{phase==='collected'?m.collected:sent?m.alreadySent:unresolved?m[prior!.status]:canPrepare?(!view.sender||!view.recipients.length?m.waitingAddress:!notice.recipient&&view.recipients.length>1?m.selectPickup:m.waitAll):m.readyToSend}</p>
    {phase!=='collected'&&(prior?.status==='failed'||prior?.status==='checkedFailed')&&<p className="inline-notice">{m.refusedPickup}</p>}
    {phase!=='collected'&&!sent&&!unresolved&&<>
      <fieldset className="mail-grid" disabled={busy}>
        <FormField label={m.recipient}>{id=><Select id={id} value={to?.address??''} onChange={e=>setAddress(e.target.value)}>
          <option value="">{m.selectAddress}</option>{view.recipients.map(r=><option key={r.address} value={r.address}>{r.name} · {r.address}</option>)}</Select>}</FormField>
        <FormField label={m.language}>{id=><Select id={id} value={language} onChange={e=>setLanguage(e.target.value as Locale)}>
          <option value="de">Deutsch</option><option value="ru">Русский</option></Select>}</FormField>
      </fieldset>
      {canPrepare?<div><Button variant="secondary" disabled={busy||!to||(notice.recipient===to.address&&notice.locale===language)}
        onClick={()=>void dispatch({action:'save-pickup',orderId,version:notice.version,locale:language,recipient:to?.address})}>{m.savePickup}</Button>
        {notice.version>0&&<p className="field-help">{m.savedPickup} · {notice.recipient} · {notice.locale.toUpperCase()}</p>}</div>:
        <>{letter&&<LetterPreview letter={letter} language={language}/>}
          <div><Button disabled={busy||!letter||!view.sender} onClick={submit}>{m.sendPickup}</Button></div></>}
    </>}
  </section>;
}
