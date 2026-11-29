'use client';
import {useEffect,useRef,useState} from 'react';
import Link from 'next/link';
import {Button,FormField,PageHeader,TextInput} from '@/components/ui/controls';
import type {CustomerKind} from '@/customer-workspace/customer-contract';
import {useLocalization} from '@/localization/localization-provider';
import {useStaffAccess} from '@/staff-access/access-provider';
import {useDocumentRequest} from '@/reception-documents/use-documents';
import {mailChannels,type SenderDirectory,type SenderProfile} from './contract';
import {mailText} from './text';
import './mail.css';

type SettingsProps = {
  channel:CustomerKind; profile:SenderProfile|null; legacy:string|null;
  onSave:(channel:CustomerKind,profile:SenderProfile,assigned:boolean)=>void;
  refresh:()=>void;
};
function SenderSettings({channel,profile,legacy,onSave,refresh}:SettingsProps) {
  const {locale}=useLocalization(),m=mailText[locale],request=useDocumentRequest('document-mail');
  const [editing,edit]=useState(false),[busy,setBusy]=useState(false);
  const [notice,setNotice]=useState<''|'saved'|'badConfig'|'inUse'|'mailboxChanged'>('');
  const lock=useRef(false);
  async function submit(form?:HTMLFormElement) {
    if(lock.current)return;
    lock.current=true;setBusy(true);setNotice('');
    try{
      const data=form?new FormData(form):null;
      const body=data?{action:'save-sender',channel,previous:profile?.address??null,address:data.get('address'),
        host:data.get('host'),port:Number(data.get('port')),username:data.get('username'),password:data.get('password')}:
        {action:'assign-sender',channel,address:legacy};
      const response=await request(body);
      onSave(channel,(await response.json()).data,!form);
      edit(false);setNotice('saved');
    }catch(error){
      const code=error instanceof Error?error.message:'';
      setNotice(code==='MAIL_ADDRESS_IN_USE'?'inUse':code==='CONFLICT'?'mailboxChanged':'badConfig');
    }finally{lock.current=false;setBusy(false);}
  }
  return <>
    {editing?<form className="mail-stack" onSubmit={e=>{e.preventDefault();void submit(e.currentTarget);}} autoComplete="off">
      <p className="field-help">{m.setupHelp}</p><fieldset disabled={busy} className="mail-grid">
        <FormField label={m.address}>{id=><TextInput id={id} name="address" type="email" defaultValue={profile?.address} required maxLength={254}/>}</FormField>
        <FormField label={m.host}>{id=><TextInput id={id} name="host" autoCapitalize="none" defaultValue={profile?.host} required maxLength={253}/>}</FormField>
        <FormField label={m.port} help="465 · TLS / 587 · STARTTLS">{(id,help)=><TextInput id={id} aria-describedby={help} type="number" name="port" defaultValue={profile?.port??465} required min={1} max={65535}/>}</FormField>
        <FormField label={m.user}>{id=><TextInput id={id} name="username" autoCapitalize="none" defaultValue={profile?.username} required maxLength={254}/>}</FormField>
        <FormField label={m.password}>{id=><TextInput id={id} name="password" type="password" autoComplete="new-password" required maxLength={1024}/>}</FormField>
      </fieldset><div className="mail-actions"><Button type="submit" disabled={busy}>{busy?m.busy:m.save}</Button>
        <Button variant="ghost" disabled={busy} onClick={()=>{edit(false);setNotice('');}}>{m.cancel}</Button></div>
    </form>:<>
      <p>{profile?m.configured+' · '+profile.address:m.notConfigured}</p>
      <div className="mail-actions"><Button variant="secondary" disabled={busy} onClick={()=>{edit(true);setNotice('');}}>{profile?m.edit:m.setup}</Button>
        {!profile&&legacy&&<Button variant="secondary" disabled={busy} onClick={()=>void submit()}>{m.assignMailbox} · {legacy}</Button>}</div>
    </>}
    {notice&&<p role={notice==='saved'?'status':'alert'}>{m[notice]} {notice==='mailboxChanged'&&<Button variant="ghost" onClick={refresh}>{m.refresh}</Button>}</p>}
  </>;
}
function ChannelDirectory({manage}:{manage:boolean}) {
  const {locale}=useLocalization(),m=mailText[locale],request=useDocumentRequest('document-mail');
  const [directory,setDirectory]=useState<SenderDirectory|null>(null),[failed,setFailed]=useState(false),[revision,reload]=useState(0);
  useEffect(()=>{
    if(!manage)return;
    let active=true;
    request({action:'sender'}).then(r=>r.json()).then(r=>{if(active){setDirectory(r.data);setFailed(false);}})
      .catch(()=>{if(active)setFailed(true);});
    return ()=>{active=false;};
  },[manage,request,revision]);
  const refresh=()=>reload(v=>v+1);
  function saved(channel:CustomerKind,profile:SenderProfile,assigned:boolean){
    setDirectory(old=>old?{...old,[channel]:profile,legacy:assigned?null:old.legacy}:old);
  }
  return <>
    {manage&&failed&&<p role="alert">{m.error} <Button variant="ghost" onClick={refresh}>{m.refresh}</Button></p>}
    {manage&&directory?.legacy&&<p className="inline-notice">{m.legacyMailbox} · {directory.legacy}</p>}
    <div className="mail-channels">{mailChannels.map(channel=><section key={channel} className="panel mail-panel" aria-label={m[channel]}>
      <h2>{m[channel]}</h2>
      <Link className="button button-secondary" href={'/orders?kind='+channel}>{m.channelOrders}</Link>
      {manage&&(directory?<SenderSettings channel={channel} profile={directory[channel]} legacy={directory.legacy} onSave={saved} refresh={refresh}/>:
        !failed&&<p role="status">{m.busy}</p>)}
    </section>)}</div>
  </>;
}
export function CommunicationWorkspace(){
  const {locale}=useLocalization(),m=mailText[locale],{hasPermission,session,transportSuspended}=useStaffAccess();
  if(!session||transportSuspended)return null;
  const manage=hasPermission('workspace:finance');
  return <><PageHeader title={m.communication} description={m.entry}/>
    <ChannelDirectory key={session.contextId+String(manage)} manage={manage}/></>;
}
