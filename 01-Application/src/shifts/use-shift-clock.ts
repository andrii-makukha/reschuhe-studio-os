"use client";
import { useCallback, useEffect, useRef, useState } from 'react';
import { useStaffAccess } from '@/staff-access/access-provider';
import { invalidateBusinessPrivacy, suspendBusinessTransport } from '@/staff-access/access-events';
import { canRecord, type GeneralCategory, type GeneralCommand, type ShiftAction, type ShiftCommand, type ShiftView } from './shift-contract';
import { SHIFT_CHANGED, announceShiftChange } from './shift-events';

type Notice='saved'|'unknown'|'conflict'|'clock'|'service'|null;
export function useShiftClock(date:string,team:boolean) {
  const {session,refresh,transportSuspended}=useStaffAccess();
  const [result,setResult]=useState<{key:string;scope:string;view:ShiftView;received:number}|null>(null);
  const [revision,setRevision]=useState(0),[busy,setBusy]=useState(false),[notice,setNotice]=useState<Notice>(null);
  const [minimumVersion,setMinimumVersion]=useState(0);
  const [minimumGeneral,setMinimumGeneral]=useState(0);
  const command=useRef<ShiftCommand|GeneralCommand|null>(null),sending=useRef(false),lifetime=useRef<AbortController|null>(null);
  const csrf=session?.csrfToken, scope=JSON.stringify([session?.contextId,team]), key=JSON.stringify([scope,date]);
  const reload=useCallback(()=>setRevision(n=>n+1),[]);
  useEffect(()=>{const ctrl=new AbortController();lifetime.current=ctrl;return()=>{ctrl.abort();command.current=null;};},[]);
  const send=useCallback(async(body:object,signal:AbortSignal)=>{
    const response=await fetch('/api/shifts/clock',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrf!},
      credentials:'same-origin',cache:'no-store',body:JSON.stringify(body),signal});
    if (signal.aborted) throw Error('CANCELLED');
    if (response.status===401||response.status===403||response.status===503) {
      invalidateBusinessPrivacy(response.status===401?'UNAUTHENTICATED':response.status===403?'FORBIDDEN':'STORAGE_UNAVAILABLE');
      void refresh(); throw Error('PRIVATE');
    }
    return {response,json:await response.json()};
  },[csrf,refresh]);
  useEffect(()=>{
    if (!csrf||transportSuspended) return;
    const ctrl=new AbortController(); let loading=false;
    async function read() {
      if (loading||document.hidden||ctrl.signal.aborted) return;
      loading=true;
      try {
        const {response,json}=await send({action:'view',team,...(date?{date}:{})},ctrl.signal);
        if (ctrl.signal.aborted) return;
        if (!response.ok||json.ok!==true||!Number.isSafeInteger(json.data?.version)||!Array.isArray(json.data?.day?.intervals)) throw Error('UNAVAILABLE');
        setResult({key,scope,view:json.data,received:performance.now()});
      } catch(error) {
        if (!ctrl.signal.aborted && !(error instanceof Error&&error.message==='PRIVATE')) suspendBusinessTransport();
      } finally {loading=false;}
    }
    void read();
    const tick=window.setInterval(read,5000);window.addEventListener('focus',read);window.addEventListener(SHIFT_CHANGED,read);document.addEventListener('visibilitychange',read);
    return()=>{ctrl.abort();clearInterval(tick);window.removeEventListener('focus',read);window.removeEventListener(SHIFT_CHANGED,read);document.removeEventListener('visibilitychange',read);};
  },[csrf,transportSuspended,send,key,scope,date,team,revision]);
  const view=!transportSuspended&&result?.scope===scope?result.view:null;
  const dayLoading=!!view&&result?.key!==key;
  const syncing=!!view && (view.version<minimumVersion || view.general.version<minimumGeneral);
  const locked=busy||notice==='unknown'||!view||syncing;
  async function record(action?:ShiftAction|'general',expectedVersion?:number,category:GeneralCategory|null=null) {
    const signal=lifetime.current?.signal;
    if (!signal||signal.aborted||sending.current||!csrf||transportSuspended) return;
    if (action && (locked||!view)) return;
    if (action && action!=='general' && view && ((expectedVersion!==undefined && expectedVersion!==view.version)||!canRecord(view.state,action))) {
      setNotice('conflict');reload();return;
    }
    const body=action==='general' && view
      ? {action,category,expectedVersion:view.general.version,shiftVersion:view.version,commandId:crypto.randomUUID()} satisfies GeneralCommand
      : action && action!=='general'?{action,expectedVersion:expectedVersion??view!.version,commandId:crypto.randomUUID()}:command.current;
    if (!body) return;
    command.current=body;sending.current=true;setBusy(true);setNotice(null);
    try {
      const {response,json}=await send(body,signal);
      if (signal.aborted) return;
      if(response.ok && json.ok===true && json.data?.commandId===body.commandId && json.data.action===body.action &&
        json.data.version===body.expectedVersion+1 && Number.isSafeInteger(json.data.at)) {
        command.current=null;
        if(body.action==='general')setMinimumGeneral(json.data.version);
        else setMinimumVersion(json.data.version);
        setNotice('saved');reload();announceShiftChange();
      } else if ([400,409].includes(response.status)&&json.ok===false) {
        command.current=null;setNotice(json.error==='ACTIVE_SERVICE'?'service':json.error==='CLOCK_CONFLICT'?'clock':'conflict');reload();
      } else setNotice('unknown');
    } catch(error) {if(!signal.aborted && !(error instanceof Error&&error.message==='PRIVATE'))setNotice('unknown');}
    finally {if(!signal.aborted){sending.current=false;setBusy(false);}}
  }
  return {view,dayLoading,reload,received:result?.received??0,syncing,notice,locked,busy,record};
}
