'use client';
import { useCallback, useEffect, useRef } from 'react';
import { useStaffAccess } from '@/staff-access/access-provider';
import { invalidateBusinessPrivacy } from '@/staff-access/access-events';

export function useDocumentRequest(endpoint:'customer-feedback'|'reception-documents'|'invoice-archive'|'order-card'|'accounting-register'|'document-mail'|'day-summary'|'service-margin'|'service-quality' | 'system-health' | 'settings'='reception-documents') {
  const {session, refresh}=useStaffAccess();
  const csrf=session?.csrfToken, life=useRef<AbortController|null>(null);
  useEffect(()=>{const c=new AbortController();life.current=c;return ()=>c.abort();},[csrf]);
  return useCallback(async (body: object, pdf=false)=>{
    const signal=life.current?.signal;
    if(!csrf || !signal || signal.aborted) throw Error('CLOSED');
    const response=await fetch('/api/'+endpoint+(pdf?'/pdf':''),{method:'POST', credentials:'same-origin', cache:'no-store',signal,
      headers:{'Content-Type':'application/json','X-CSRF-Token':csrf}, body:JSON.stringify(body)});
    if([401,403,503].includes(response.status)){
      invalidateBusinessPrivacy(response.status===401?'UNAUTHENTICATED':response.status===403?'FORBIDDEN':'STORAGE_UNAVAILABLE');void refresh();throw Error('CLOSED');
    }
    if(!response.ok) throw Error((await response.json()).error);
    return response;
  },[csrf,refresh,endpoint]);
}
