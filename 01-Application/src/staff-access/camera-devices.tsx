"use client";
import { useEffect, useRef, useState } from 'react';
import { Button, FormField, Select, TextInput } from '@/components/ui/controls';
import { useLocalization } from '@/localization/localization-provider';
import { accessErrorCode, useStaffAccess } from './access-provider';
import { accessErrorMessage } from './access-errors';
import { PasswordInput } from './password-input';
import type { AccessEmployee, CameraDevice } from './access-contract';

export function CameraDevices({employees}:{employees:readonly AccessEmployee[]}) {
  const {messages:m}=useLocalization();
  const {read,mutate}=useStaffAccess();
  const [open,setOpen]=useState(false),[devices,setDevices]=useState<CameraDevice[]>([]);
  const [employee,setEmployee]=useState(''),[label,setLabel]=useState(''),[file,setFile]=useState<File|null>(null);
  const [fileVersion,setFileVersion]=useState(0);
  const [busy,setBusy]=useState(false),[error,setError]=useState(''),[confirm,setConfirm]=useState('');
  const revision=useRef(0);
  const [loaded,setLoaded]=useState(false);
  const [reauth,setReauth]=useState(false),[password,setPassword]=useState('');
  useEffect(()=>{
    if(!open)return;
    const start=revision.current;
    let active=true;
    read<CameraDevice[]>('camera-devices').then(rows=>{if(active&&start===revision.current){setDevices(rows);setLoaded(true);}})
      .catch(e=>{if(active&&start===revision.current)setError(accessErrorMessage(accessErrorCode(e),m)??'');});
    return ()=>{active=false;};
  },[open,read,m]);
  async function change(action:'bind'|'revoke') {
    if(busy)return;
    setBusy(true);setError('');
    try {
      if(reauth){await mutate('reauthenticate',{currentPassword:password});setPassword('');setReauth(false);}
      let rows:CameraDevice[];
      if(action==='bind'){
        if(!file || file.size>12000){setError(m.cameraBadCert);return;}
        const pem=(await file.text()).trim();
        if(!/^-----BEGIN CERTIFICATE-----\r?\n[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----$/.test(pem)){
          setError(m.cameraBadCert);return;
        }
        rows=await mutate('bind-camera',{employee,label,pem});
        setLabel('');setFile(null);setFileVersion(v=>v+1);
      }else{
        rows=await mutate('revoke-camera',{fingerprint:confirm});
        setConfirm('');
      }
      revision.current++;setDevices(rows);setLoaded(true);
    }catch(e){
      const code=accessErrorCode(e);
      if(code==='REAUTHENTICATION_REQUIRED')setReauth(true);
      setError(code==='INVALID_INPUT'?m.cameraBadCert:accessErrorMessage(code,m)??'');
    }finally{setPassword('');setBusy(false);}
  }
  return <details className="panel pu-directory" onToggle={e=>setOpen(e.currentTarget.open)}>
    <summary>{m.cameraDevices}</summary>
    {open&&<><p className="field-help">{m.cameraRegistryHelp}</p>
      <form onSubmit={e=>{e.preventDefault();void change('bind');}}>
        <FormField label={m.cameraEmployee}>{id=><Select id={id} required value={employee} onChange={e=>setEmployee(e.target.value)}>
          <option value="">{m.cameraChooseEmployee}</option>
          {employees.filter(e=>e.active && e.roles.some(r=>r!=='Admin')).map(e=><option key={e.id} value={e.id}>{e.displayName}</option>)}
        </Select>}</FormField>
        <FormField label={m.cameraDeviceName}>{id=><TextInput id={id} required maxLength={60} value={label} onChange={e=>setLabel(e.target.value)}/>}</FormField>
        <FormField label={m.cameraCertificate}>{id=><input key={fileVersion} id={id} required={!file} type="file" accept=".pem,.crt,.cer" onChange={e=>setFile(e.target.files?.[0]??null)}/>}</FormField>
        <Button type="submit" disabled={busy||!employee||!label.trim()||!file}>{m.cameraBind}</Button>
      </form>
      {reauth&&<PasswordInput label={m.accessCurrentPassword} value={password} onChange={setPassword}/>}
      {error&&<p role="alert">{error}</p>}
      {loaded&&!devices.length&&<p>{m.cameraEmpty}</p>}
      <ul>{devices.map(d=><li key={d.fingerprint}>
        <span><strong>{d.label}</strong> · {employees.find(e=>e.id===d.employeeId)?.displayName}
          <small className="cell-detail">{d.fingerprint.slice(-17)}{new Date(d.expiresAt) < new Date() && ' · '+m.cameraExpired}</small></span>
        {d.revokedAt!==null?<span>{m.cameraRevoked}</span>:confirm===d.fingerprint?
          <div><Button disabled={busy} onClick={()=>void change('revoke')}>{m.cameraConfirmRevoke}</Button>
            <Button variant="ghost" onClick={()=>setConfirm('')}>{m.accessCancel}</Button></div>:
          <Button variant="secondary" onClick={()=>setConfirm(d.fingerprint)}>{m.cameraRevoke}</Button>}
      </li>)}</ul>
    </>}
  </details>;
}
