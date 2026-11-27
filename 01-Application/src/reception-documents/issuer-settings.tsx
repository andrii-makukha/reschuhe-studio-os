'use client';
import { useEffect, useState } from 'react';
import { Button, TextInput } from '@/components/ui/controls';
import { useLocalization } from '@/localization/localization-provider';
import type { IssuerProfile } from './contract';
import { documentText } from './text';
import { useDocumentRequest } from './use-documents';

const blank:IssuerProfile={name:'',address:'',taxId:'',iban:'',version:0};
export function IssuerSettings() {
  const {locale}=useLocalization(), m=documentText[locale], request=useDocumentRequest();
  const [profile,setProfile]=useState<IssuerProfile|null>(null), [busy,setBusy]=useState(false),[notice,setNotice]=useState(''),[reload,setReload]=useState(0);
  useEffect(()=>{let current=true;
    request({action:'issuer'}).then(r=>r.json()).then(({data})=>{if(current)setProfile(data??blank);}).catch(()=>{if(current)setNotice('error');});
    return ()=>{current=false;};
  },[request,reload]);
  async function save() {
    if(!profile || busy) return;
    setBusy(true);setNotice('');
    try{const {data}=await (await request({action:'save-issuer',...profile})).json();setProfile(data);setNotice('issuerSaved');}
    catch(e){const code=e instanceof Error?e.message:'';
      setNotice(code==='INVALID_INPUT'?'ibanInvalid':code==='CONFLICT'?'conflict':'error');
      if(code==='CONFLICT')setReload(n=>n+1);
    }finally{setBusy(false);}
  }
  return <details className="panel doc-settings" id="document-issuer"><summary>{m.profile}</summary>
    {profile && <form className="doc-fields" onSubmit={e=>{e.preventDefault();void save();}}>
      {(['name','address','iban','taxId'] as const).map(key=><label key={key}>{m[key]}
        <TextInput value={profile[key]} required={key==='name'||key==='address'} maxLength={{name:180,address:250,iban:46,taxId:60}[key]}
          onChange={e=>{setProfile({...profile,[key]:e.target.value});setNotice('');}}/></label>)}
      <Button disabled={busy} type="submit">{m.save}</Button>
    </form>}
    {notice && <p role="status">{m[notice as 'error'|'ibanInvalid'|'conflict'|'issuerSaved']}</p>}
    {!profile && notice && <Button variant="secondary" onClick={()=>setReload(n=>n+1)}>{m.retry}</Button>}
  </details>;
}
