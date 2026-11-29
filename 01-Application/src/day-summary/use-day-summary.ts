'use client';

import { useEffect, useRef, useState } from 'react';
import { useDocumentRequest } from '@/reception-documents/use-documents';
import { accessInvalidatedEvent, businessPrivacyResetEvent, businessPrivacyRecoveryEvent, businessTransportSuspendEvent } from '@/staff-access/access-events';
import type { DaySummary } from './contract';

export function useDashboardRead<T>(endpoint: 'day-summary' | 'service-margin' | 'service-quality' | 'system-health', input: object) {
  const request=useDocumentRequest(endpoint);
  const query=JSON.stringify(input);
  const [result,setResult]=useState<{query:string;data:T}|null>(null);
  const [pending,setPending]=useState(true),[failed,setFailed]=useState(false);
  const refresh=useRef<()=>void>(()=>{});
  useEffect(()=>{
    let epoch=0,blocked=false,running=false;
    function clear() {
      epoch++; running=false; blocked=true;
      setResult(null);setPending(false);
    }
    async function read() {
      if(blocked||running||document.visibilityState!=='visible')return;
      const stamp=epoch;running=true;setPending(true);setFailed(false);
      try {
        const response=await request(JSON.parse(query) as object);
        const body=await response.json() as {data:T};
        if(stamp===epoch)setResult({query,data:body.data});
      }catch{
        if(stamp===epoch){setResult(null);setFailed(true);}
      }finally{
        if(stamp===epoch){running=false;setPending(false);}
      }
    }
    function recovered(){blocked=false;void read();}
    const invalidate=[accessInvalidatedEvent,businessPrivacyResetEvent,businessTransportSuspendEvent];
    invalidate.forEach(type=>window.addEventListener(type,clear));
    window.addEventListener(businessPrivacyRecoveryEvent,recovered);
    window.addEventListener('focus',read);
    document.addEventListener('visibilitychange',read);
    const timer=window.setInterval(read,45_000);
    refresh.current=read;void read();
    return ()=>{
      epoch++;blocked=true;window.clearInterval(timer);
      refresh.current=()=>{};
      invalidate.forEach(type=>window.removeEventListener(type,clear));
      window.removeEventListener(businessPrivacyRecoveryEvent,recovered);
      window.removeEventListener('focus',read);document.removeEventListener('visibilitychange',read);
    };
  },[request,query]);
  return {summary:result?.query === query ? result.data : null,pending,failed,refresh:()=>refresh.current()};
}

export function useDaySummary() {
  return useDashboardRead<DaySummary>('day-summary', {action:'view'});
}
