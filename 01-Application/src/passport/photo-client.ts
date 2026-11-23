"use client";
import { useCallback } from 'react';
import { useStaffAccess } from '@/staff-access/access-provider';
import { invalidateBusinessPrivacy, suspendBusinessTransport } from '@/staff-access/access-events';
export type PhotoRequest=(op:'privacy'|'gallery'|'photo'|'upload'|'device'|'capture',payload:Record<string,unknown>,signal:AbortSignal,file?:File)=>Promise<Response>;
export function usePhotoRequest():PhotoRequest {
  const {session,refresh}=useStaffAccess(),csrf=session?.csrfToken;
  return useCallback<PhotoRequest>(async(op,payload,signal,file)=>{
    const headers:Record<string,string>={'X-CSRF-Token':csrf??''};
    let body:File|string;
    if(file) {
      const {visitId,commandId,...details}=payload;
      headers['Content-Type']='application/octet-stream';headers['X-Visit-Id']=String(visitId);headers['X-Command-Id']=String(commandId);
      headers['X-Photo-Details']=encodeURIComponent(JSON.stringify(details));body=file;
    } else {headers['Content-Type']='application/json';body=JSON.stringify(payload);}
    let response:Response;
    try {response=await fetch('/api/passport/'+op,{method:'POST',credentials:'same-origin',cache:'no-store',redirect:'error',signal,headers,body});}
    catch(e) {if(!signal.aborted)suspendBusinessTransport();throw e;}
    if(signal.aborted)throw Error('ABORTED');
    if(response.ok)return response;
    if([401,403,503].includes(response.status)) {
      invalidateBusinessPrivacy(response.status===401?'UNAUTHENTICATED':response.status===403?'FORBIDDEN':'STORAGE_UNAVAILABLE');
      void refresh();throw Error('PRIVATE');
    }
    if([413,415].includes(response.status))throw Error('INVALID_PHOTO');
    const failure=await response.json();
    throw Error(typeof failure.error==='string'?failure.error:'UNKNOWN');
  },[csrf,refresh]);
}
