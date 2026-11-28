'use client';
import {useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import {Button,FormField,PageHeader,TextInput} from '@/components/ui/controls';
import {useLocalization} from '@/localization/localization-provider';
import {useStaffAccess} from '@/staff-access/access-provider';
import {useDocumentRequest} from '@/reception-documents/use-documents';
import type {SenderProfile} from './contract';
import {mailText} from './text';
import './mail.css';

function SenderSettings(){
  const {locale}=useLocalization(),m=mailText[locale],request=useDocumentRequest('document-mail');
  const [profile,setProfile]=useState<SenderProfile|null|undefined>(undefined),[editing,edit]=useState(false);
  const [busy,setBusy]=useState(false),[notice,setNotice]=useState<''|'saved'|'badConfig'|'error'>(''),[reload,refresh]=useState(0);
  const lock=useRef(false);
  useEffect(()=>{let active=true;
    request({action:'sender'}).then(r=>r.json()).then(r=>{if(active)setProfile(r.data);})
      .catch(()=>{if(active)setNotice('error');});
    return ()=>{active=false;};
  },[request,reload]);
  async function save(form:HTMLFormElement) {
    if(lock.current)return;lock.current=true;setBusy(true);setNotice('');
    const data=new FormData(form);
    try{
      const r=await request({action:'save-sender',address:data.get('address'),host:data.get('host'),port:Number(data.get('port')),username:data.get('username'),password:data.get('password')});
      setProfile((await r.json()).data);edit(false);setNotice('saved');
    }catch{setNotice('badConfig');}finally{lock.current=false;setBusy(false);}
  }
  return <section className="panel mail-panel" aria-label={m.settings}><h2>{m.settings}</h2>
    {profile===undefined?(!notice&&<p role="status">{m.busy}</p>):!editing?<><p>{profile?m.configured+' · '+profile.address:m.notConfigured}</p>
      <Button variant="secondary" onClick={()=>{edit(true);setNotice('');}}>{profile?m.edit:m.setup}</Button></>:
      <form className="mail-stack" onSubmit={e=>{e.preventDefault();void save(e.currentTarget);}} autoComplete="off">
        <p className="field-help">{m.setupHelp}</p><fieldset disabled={busy} className="mail-grid">
        <FormField label={m.address}>{id=><TextInput id={id} name="address" type="email" defaultValue={profile?.address} required maxLength={254}/>}</FormField>
        <FormField label={m.host}>{id=><TextInput id={id} name="host" autoCapitalize="none" defaultValue={profile?.host} required maxLength={253}/>}</FormField>
        <FormField label={m.port} help="465 · TLS / 587 · STARTTLS">{id=><TextInput id={id} type="number" min={1} max={65535} name="port" defaultValue={profile?.port??465} required/>}</FormField>
        <FormField label={m.user}>{id=><TextInput id={id} name="username" autoCapitalize="none" defaultValue={profile?.username} required maxLength={254}/>}</FormField>
        <FormField label={m.password}>{id=><TextInput id={id} type="password" name="password" autoComplete="new-password" required maxLength={1024}/>}</FormField>
        </fieldset><div className="mail-actions"><Button type="submit" disabled={busy}>{busy?m.busy:m.save}</Button>
        <Button variant="ghost" disabled={busy} onClick={()=>{edit(false);setNotice('');}}>{m.cancel}</Button></div>
      </form>}
    {notice&&<p role={notice==='saved'?'status':'alert'}>{m[notice]} {notice==='error'&&<Button variant="ghost" onClick={()=>{setNotice('');refresh(n=>n+1);}}>{m.refresh}</Button>}</p>}
  </section>;
}
export function CommunicationWorkspace(){
  const {locale}=useLocalization(),m=mailText[locale],{hasPermission,session,transportSuspended}=useStaffAccess();
  if(!session||transportSuspended)return null;
  return <><PageHeader title={m.communication}/><section className="panel mail-panel"><p>{m.entry}</p><Link className="button button-secondary" href="/orders">{m.orders}</Link></section>
    {hasPermission('workspace:finance')&&<SenderSettings key={session.contextId}/>}</>;
}
