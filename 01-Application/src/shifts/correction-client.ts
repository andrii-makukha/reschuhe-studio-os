"use client";
import { useCallback, useEffect, useRef, useState } from 'react';
import { useStaffAccess } from '@/staff-access/access-provider';
import { invalidateBusinessPrivacy, suspendBusinessTransport } from '@/staff-access/access-events';
import type { CorrectionPage, CorrectionReceipt } from './corrections-contract';

export type CorrectionQuery = 'mine'|'team';
export type WriteCorrection = {action:'submit';target:object;reason:string;commandId:string} |
  {action:'approve'|'reject';id:number;note:string;confirmSelf:boolean;commandId:string};
export function useCorrections(scope:CorrectionQuery, history:boolean, before:number|null, onChange:()=>void) {
  const {session,refresh}=useStaffAccess();
  const csrf=session?.csrfToken;
  const [revision,setRevision]=useState(0),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
  const pending=useRef<WriteCorrection|null>(null),sending=useRef(false),lifetime=useRef<AbortController|null>(null);
  const key=JSON.stringify([session?.contextId,scope,history,before]);
  const [list,setList]=useState<{key:string;page:CorrectionPage}|null>(null);
  useEffect(()=>{const ctrl=new AbortController();lifetime.current=ctrl;return()=>{ctrl.abort();pending.current=null;};},[]);
  const post=useCallback(async<T,>(body:object,signal:AbortSignal):Promise<T>=>{
    const response=await fetch('/api/shifts/corrections',{method:'POST',credentials:'same-origin',cache:'no-store',signal,
      headers:{'Content-Type':'application/json','X-CSRF-Token':csrf!},body:JSON.stringify(body)});
    if(signal.aborted)throw Error('CANCELLED');
    if([401,403,503].includes(response.status)){
      invalidateBusinessPrivacy(response.status===401?'UNAUTHENTICATED':response.status===403?'FORBIDDEN':'STORAGE_UNAVAILABLE');
      void refresh();throw Error('PRIVATE');
    }
    const value=await response.json();
    if(signal.aborted)throw Error('CANCELLED');
    if(response.ok&&value.ok===true)return value.data as T;
    if([400,409].includes(response.status)&&value.ok===false&&typeof value.error==='string')throw Error(value.error);
    throw Error('UNKNOWN');
  },[csrf,refresh]);
  useEffect(()=>{
    if(!csrf)return;
    const ctrl=new AbortController();let reading=false;
    async function read(){
      if(document.hidden||reading||ctrl.signal.aborted)return;
      reading=true;
      try{
        const page=await post<CorrectionPage>({action:'list',scope,history,...(before?{before}:{})},ctrl.signal);
        if(!Array.isArray(page?.items))throw Error('UNKNOWN');
        if(!ctrl.signal.aborted)setList({key,page});
      }catch(error){if(!ctrl.signal.aborted && !(error instanceof Error&&error.message==='PRIVATE'))suspendBusinessTransport();}
      finally{reading=false;}
    }
    void read();const timer=setInterval(read,5000);
    window.addEventListener('focus',read);document.addEventListener('visibilitychange',read);
    return()=>{ctrl.abort();clearInterval(timer);window.removeEventListener('focus',read);document.removeEventListener('visibilitychange',read);};
  },[post,before,scope,history,csrf,key,revision]);
  const reload=()=>{setRevision(v=>v+1);onChange();};
  async function write(body:WriteCorrection) {
    const signal=lifetime.current?.signal;
    if(!signal||signal.aborted||sending.current)return false;
    if(pending.current&&pending.current.commandId!==body.commandId)return false;
    pending.current=body;sending.current=true;setBusy(true);setNotice('');
    try{
      const result=await post<CorrectionReceipt>(body,signal);
      if(signal.aborted)return false;
      if(result?.action!==body.action||result.commandId!==body.commandId||!Number.isSafeInteger(result.id)||result.id<1||
        (body.action!=='submit'&&body.id!==result.id))throw Error('UNKNOWN');
      pending.current=null;setNotice(body.action==='submit'?'SENT':'DECIDED');reload();return true;
    }catch(e){
      if(signal.aborted)return false;
      const code=e instanceof Error?e.message:'UNKNOWN';
      if(['INVALID_INPUT','CONFLICT','INVALID_END','INVALID_INTERVAL','SELF_REVIEW','NOT_AVAILABLE','SHIFT_OVERLAP','SERVICE_OVERLAP','ACTIVE_SERVICE','CLOCK_CONFLICT','CORRECTION_PENDING'].includes(code)){
        pending.current=null;setNotice(code);reload();
      }else if(code!=='PRIVATE')setNotice('UNKNOWN');
      return false;
    }finally{if(!signal.aborted){sending.current=false;setBusy(false);}}
  }
  return {page:list?.key===key?list.page:null,busy,notice,post,write,clear:()=>{if(!pending.current)setNotice('');},
    retry:()=>pending.current?write(pending.current):Promise.resolve(false)};
}
