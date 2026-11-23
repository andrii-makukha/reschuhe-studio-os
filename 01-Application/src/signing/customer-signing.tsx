"use client";
import {useCallback,useEffect,useRef,useState} from 'react';
import {useStaffAccess} from '@/staff-access/access-provider';
import {invalidateBusinessPrivacy,suspendBusinessTransport} from '@/staff-access/access-events';
import {useLocalization} from '@/localization/localization-provider';
import {formatDate} from '@/localization/formatting';
import {Button,Select} from '@/components/ui/controls';
import {signingPage,signedCopy,readReturn,downloadText} from './portable';
import type {Issued,Saved,Summary,SigningLocale,Purpose} from './document';

export function CustomerSigning({accountId,active}:{accountId:string;active:boolean}){
 const {session,refresh}=useStaffAccess(),{messages:m,locale}=useLocalization();
 const [language,setLanguage]=useState<SigningLocale>(locale),[rows,setRows]=useState<Summary[]>([]),[opened,setOpened]=useState<Saved|null>(null);
 const [packet,setPacket]=useState<{body:string;name:string}|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const [visible,show]=useState(false);
 const lifetime=useRef<AbortController|null>(null);
 const csrf=session?.csrfToken;
 const call=useCallback(async<T,>(action:string,fields:object={},signal?:AbortSignal):Promise<T>=>{
   let res:Response;
   try{res=await fetch('/api/customer-signing',{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',signal,
     headers:{'Content-Type':'application/json','X-CSRF-Token':csrf??''},body:JSON.stringify({...fields,accountId,action})});}
   catch(e){if(!signal?.aborted)suspendBusinessTransport();throw e;}
   if([401,403,503].includes(res.status)){invalidateBusinessPrivacy(res.status===401?'UNAUTHENTICATED':res.status===403?'FORBIDDEN':'STORAGE_UNAVAILABLE');void refresh();}
   const body=await res.json();if(!res.ok)throw Error(body.error??'INVALID_INPUT');return body.data;
 },[accountId,csrf,refresh]);
 useEffect(()=>{
   const c=new AbortController();lifetime.current=c;
   if(visible)void call<Summary[]>('list',{},c.signal).then(r=>{if(!c.signal.aborted)setRows(r);}).catch(()=>{if(!c.signal.aborted)setError(m.signFailed);});
   return ()=>c.abort();
 },[visible,call,m.signFailed]);
 async function run(fn:(signal:AbortSignal)=>Promise<void>){
   const c=lifetime.current;if(busy||!c||c.signal.aborted)return;
   setBusy(true);setError('');setNotice('');
   try{await fn(c.signal);}catch(e){if(!c.signal.aborted)setError(e instanceof Error&&['NOT_AVAILABLE','CONFLICT','INVALID_INPUT','ARCHIVED'].includes(e.message)?m.signMismatch:m.signFailed);}
   finally{if(!c.signal.aborted)setBusy(false);}
 }
 async function issue(signal:AbortSignal){
   const scripts=await Promise.all(['/tablet/vendor/js-sha256-1.1.0.js','/tablet/signing.js'].map(async url=>{
     const res=await fetch(url,{cache:'no-store',signal});if(!res.ok)throw Error('ASSET_UNAVAILABLE');return res.text();
   }));
   const js=scripts.join('\n;\n'),token=Array.from(crypto.getRandomValues(new Uint8Array(32)),x=>x.toString(16).padStart(2,'0')).join('');
   const issued=await call<Issued>('issue',{id:crypto.randomUUID(),token,locale:language},signal);
   if(signal.aborted)return;
   const doc={body:signingPage(issued,token,js),name:'ReSchuhe-'+issued.snapshot.number+'-'+issued.snapshot.id+'.html'};
   setPacket(doc);setNotice(m.signPrepared);
 }
 function tabletAddress(body:string) {
   const bytes = new TextEncoder().encode(body);
   return 'data:text/html;charset=utf-8;base64,' + btoa(Array.from(bytes, b => String.fromCharCode(b)).join(''));
 }
 function airDropFile(doc:{body:string;name:string}) {
   return new File([tabletAddress(doc.body)], doc.name.replace(/\.html$/, '.txt'), {type:'text/plain'});
 }
 async function sendToTablet(signal:AbortSignal) {
   if (!packet) return;
   const file = airDropFile(packet);
   if (!navigator.canShare?.({files:[file]})) {
     downloadText(tabletAddress(packet.body), file.name, file.type);
     setNotice(m.signFinder);
     return;
   }
   try {
     await navigator.share({files:[file]});
     if (!signal.aborted) setNotice(m.signAwaitReturn);
   } catch (err) {
     if (!signal.aborted) setNotice(err instanceof Error && err.name === 'AbortError' ? m.signCancelled : m.signShareFailed);
   }
 }
 async function receive(f:File,signal:AbortSignal){
   const receipt=await readReturn(f);
   await call('receive',receipt,signal);
   const [list,copy]=await Promise.all([call<Summary[]>('list',{},signal),call<Saved>('get',{id:receipt.id},signal)]);
   if(!signal.aborted){setRows(list);setOpened(copy);setPacket(null);setNotice(m.signStored);}
 }
 async function withdraw(purpose:Purpose,signal:AbortSignal){
   if(!opened)return;
   const id=opened.snapshot.id;await call('withdraw',{id,purpose},signal);
   const copy=await call<Saved>('get',{id},signal);if(!signal.aborted)setOpened(copy);
 }
 return <section className="panel" data-testid="signing">
 <h2>{m.signTitle}</h2><Button variant="secondary" disabled={busy} aria-expanded={visible} onClick={()=>{show(!visible);setPacket(null);setOpened(null);setNotice('');setError('');}}>{visible?m.close:m.signManage}</Button>
 {visible&&<><p>{m.signHelp}</p><fieldset disabled={busy}><legend>{m.signPrepare}</legend>
 <label>{m.signLang} <Select value={language} onChange={e=>{setLanguage(e.target.value as SigningLocale);setPacket(null);}}><option value="de">Deutsch</option><option value="ru">Русский</option></Select></label>
 <Button disabled={!active} onClick={()=>void run(issue)}>{m.signIssue}</Button>
 {packet&&<><p>{m.signShareHelp}</p><div className="access-inline-actions">
 <Button onClick={()=>void run(sendToTablet)}>{m.signShare}</Button>
 <Button variant="secondary" onClick={()=>{const file=airDropFile(packet);downloadText(tabletAddress(packet.body),file.name,file.type);setNotice(m.signFinder);}}>{m.signAirDropFile}</Button>
 <Button variant="secondary" onClick={()=>downloadText(packet.body,packet.name,'text/html')}>{m.signDownload}</Button>
 <Button variant="secondary" onClick={()=>void run(async()=>{
   await navigator.clipboard.writeText(tabletAddress(packet.body));setNotice(m.signCopied);
 })}>{m.signCopyLink}</Button></div></>}</fieldset>
 <p>{m.signReturnHelp}</p><label>{m.signImport} <input disabled={busy} type="file" accept=".json,.txt,application/json,text/plain" onChange={e=>{const selected=e.target.files?.[0];e.target.value='';if(selected)void run(s=>receive(selected,s));}}/></label>
 {notice&&<p role="status">{notice}</p>}{error&&<p role="alert" className="field-error">{error}</p>}
 <h3>{m.signArchive}</h3>{!rows.length&&<p>{m.signEmpty}</p>}
 <ul>{rows.map(r=><li key={r.id}><Button variant="ghost" disabled={busy} onClick={()=>void run(async signal=>{const copy=await call<Saved>('get',{id:r.id},signal);if(!signal.aborted)setOpened(copy);})}>{r.version} · {formatDate(r.receivedAt,locale,{dateStyle:'short',timeStyle:'medium'})}</Button></li>)}</ul>
 {opened&&<div data-testid="signed-copy"><p>{opened.snapshot.customer} · {opened.snapshot.number} · {opened.signature.name}</p>
 <iframe title={m.signArchive} sandbox="" srcDoc={signedCopy(opened)} style={{width:'100%',height:'34rem'}}/>
 <Button onClick={()=>downloadText(signedCopy(opened),'ReSchuhe-'+opened.snapshot.number+'-'+opened.snapshot.id+'-copy.html','text/html')}>{m.signExport}</Button>
 {(['evidence','marketing'] as const).filter(k=>opened.signature[k]).map(k=><p key={k}>{opened.snapshot.text[k]} · {opened.withdrawn.includes(k)?m.signWithdrawn:
 <Button variant="secondary" disabled={busy} onClick={()=>void run(s=>withdraw(k,s))}>{m.signWithdraw}</Button>}</p>)}</div>}</>}</section>;
}
