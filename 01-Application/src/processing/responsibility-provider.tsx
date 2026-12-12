"use client";
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useStaffAccess } from '@/staff-access/access-provider';
import { accessInvalidatedEvent, businessPrivacyResetEvent, invalidateBusinessPrivacy, suspendBusinessTransport } from '@/staff-access/access-events';
import { useWorkspace } from '@/workspaces/workspace-provider';
import { validShelfChoice } from '@/pickup/reception-shelves';
import { isPickupCommand, validShelf, validTag, type PickupCommand, type PickupReceipt } from '@/pickup/pickup-contract';
import { initialQueueQuery, type QueueQuery, type ProcessingCommand } from './queue-contract';

type PickupIntent = Pick<PickupReceipt,'action'|'commandId'|'orderId'|'tag'>;
type AtelierCommand = ProcessingCommand | PickupCommand;
type Feedback = 'equipmentFault'|'stockShort'|'dryingActive'|'dryingBusy'|'generalActive'|'reviewRequired'|'pending'|'unknown'|'done'|'conflict'|'invalid'|'splitDenied'|'target'|'expired'|'busyWorker'|'busyLot'|'pauseRequired'|'shiftRequired'|'clockConflict'|'alreadyIssued'|'notReady'|'retired'|'shelf'|'wrongOrder'|'notIssued'|'activeVisit'|'archived'|'claimClosed'|null;
interface QueueView {
  filter:QueueQuery; search:string; group:string; focusedLot?:string; panel:'cast'|'rhythm';
}
const initialView:QueueView = {filter:initialQueueQuery,search:'',group:'',panel:'cast'};
type ContextValue = { view:QueueView; updateView:(patch:Partial<QueueView>)=>void; feedback:Feedback; revision:number; pickupIntent:PickupIntent|null; pickupReceipt:PickupReceipt|null; send:(body:AtelierCommand)=>Promise<PickupReceipt|void>; retry:()=>Promise<PickupReceipt|void>;
 read:<T>(body:object,signal:AbortSignal)=>Promise<T>; clear:()=>void;
 /** F74 §3.2: the work command refused for want of a shift, sent again once the shift has started. */
 resumeAfterShift:()=>Promise<PickupReceipt|void> };
const Context=createContext<ContextValue|null>(null);
export function ResponsibilityProvider({children}:{children:ReactNode}){
 const access=useStaffAccess(),{enabled:demo,isDemoEnabled}=useWorkspace();
 const current=useRef(access),epoch=useRef(0),pending=useRef<AtelierCommand|null>(null),busy=useRef(false),blocked=useRef<AtelierCommand|null>(null);
 const [feedback,setFeedback]=useState<Feedback>(null),[revision,setRevision]=useState(0);
 useLayoutEffect(()=>{current.current=access;},[access]);
 const [pickupIntent,setPickupIntent]=useState<PickupIntent|null>(null);
 const [pickupReceipt,setPickupReceipt]=useState<PickupReceipt|null>(null);
 const [view,setView]=useState<QueueView>(initialView);
 const updateView=useCallback((patch:Partial<QueueView>)=>setView(previous=>({...previous,...patch})),[]);
 const reset=useCallback(()=>{epoch.current++;pending.current=null;busy.current=false;setFeedback(null);setView(initialView);setPickupIntent(null);setPickupReceipt(null);},[]);
 useEffect(()=>{const tracker=epoch;window.addEventListener(accessInvalidatedEvent,reset);window.addEventListener(businessPrivacyResetEvent,reset);
   return()=>{tracker.current++;pending.current=null;window.removeEventListener(accessInvalidatedEvent,reset);window.removeEventListener(businessPrivacyResetEvent,reset);};},[reset]);
 function ready(){return !!current.current.session&&current.current.status==='ready'&&!current.current.transportSuspended&&!isDemoEnabled();}
 const request=useCallback(async(body:object,signal?:AbortSignal)=>{
   const a=current.current;
   if(!a.session||a.status!=='ready'||a.transportSuspended||isDemoEnabled())throw Error('ABORTED');
   const n=epoch.current,context=a.session.contextId;
   const response=await fetch('/api/processing/actions',{method:'POST',credentials:'same-origin',cache:'no-store',signal,
    headers:{'Content-Type':'application/json','X-CSRF-Token':a.session.csrfToken},body:JSON.stringify(body)});
   if(signal?.aborted||epoch.current!==n||current.current.session?.contextId!==context)throw Error('ABORTED');
   if(response.status===401||response.status===403){invalidateBusinessPrivacy(response.status===401?'UNAUTHENTICATED':'FORBIDDEN');void a.refresh();throw Error('ABORTED');}
   const value=await response.json();
   if(signal?.aborted||epoch.current!==n||current.current.session?.contextId!==context||isDemoEnabled())throw Error('ABORTED');
   return {response,value};
 },[isDemoEnabled]);
 const read=useCallback(async <T,>(body:object,signal:AbortSignal):Promise<T>=>{
   let result:Awaited<ReturnType<typeof request>>;
   try { result=await request(body,signal); }
   catch(error){if(!signal.aborted && !(error instanceof Error && error.message==='ABORTED'))suspendBusinessTransport();throw error;}
   if(signal.aborted||isDemoEnabled())throw Error('ABORTED');
   if(!result.response.ok||!result.value.ok){
    if(result.response.status===503){invalidateBusinessPrivacy('STORAGE_UNAVAILABLE');void current.current.refresh();}
    throw Error(typeof result.value.error==='string'?result.value.error:'READ_FAILED');
   }
   return result.value.data;
 },[request,isDemoEnabled]);
 async function execute(body:AtelierCommand){
   if(busy.current||!ready())return;
   const n=epoch.current;busy.current=true;pending.current=body;setFeedback('pending');
   setPickupIntent(isPickupCommand(body)?{action:body.action,commandId:body.commandId,
      tag:'tag' in body?body.tag:null,orderId:'orderId' in body?body.orderId:null}:null);setPickupReceipt(null);
   try{
    const {response,value}=await request(body);
    if(n!==epoch.current)return;
    if(response.ok&&value.ok===true){
     const r=value.data;
     if(r?.commandId!==body.commandId||r.action!==body.action)throw Error('UNKNOWN');
     if(isPickupCommand(body)){
       const tag='tag' in body?body.tag:null;
       if(r.tag!==tag||r.orderId!==('orderId' in body?body.orderId:null)||typeof r.code!=='string')throw Error('UNKNOWN');
       switch(body.action){
        case 'aftercare-visit':
         if(!/^RS-\d{4}-[BC]-\d{4,}$/.test(r.code)||r.visit?.number!==r.code||
           typeof r.visit?.orderId!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(r.visit.orderId)||
           r.visit.orderId===body.orderId||typeof r.visit.tag!=='string'||!validTag(r.visit.tag)||r.visit.tag===body.tag)throw Error('UNKNOWN');
         break;
        case 'aftercare-claim':
        case 'aftercare-close':
         if(!/^RK-\d{6,12}$/.test(r.code)||(body.action==='aftercare-close'&&r.code!==body.claim))throw Error('UNKNOWN');
         break;
        case 'pickup-issue': if(!/^H-[0-9]{6,12}$/.test(r.code))throw Error('UNKNOWN');break;
        case 'pickup-place': if(!validShelfChoice(r.code)||r.code!==body.shelf)throw Error('UNKNOWN');break;
        default: if(!validShelf(r.code))throw Error('UNKNOWN');
       }
       setPickupReceipt(r as PickupReceipt);
     }else if(body.action==='cost-set-overhead'){
       if(r.version!==body.expectedVersion+1)throw Error('UNKNOWN');
     }else if(body.action==='cost-rate'){
       if(r.workerId!==body.workerId||r.version!==body.expectedVersion+1)throw Error('UNKNOWN');
     }else if(body.action==='equipment-create'){
       if(r.itemId!==body.commandId)throw Error('UNKNOWN');
     }else if(body.action==='equipment-fault'||body.action==='equipment-repair'){
       if(r.itemId!==body.itemId||r.version!==body.expectedVersion+1)throw Error('UNKNOWN');
     }else if(body.action==='material-profile'){
       if(r.code!==body.code||r.version!==body.expectedVersion+1)throw Error('UNKNOWN');
     }else if(body.action==='material-create'){
       if(r.materialId!==body.commandId)throw Error('UNKNOWN');
     }else if(body.action==='material-count'||body.action==='material-receive'||body.action==='material-use'){
       if(r.materialId!==body.materialId||r.version!==body.expectedVersion+1)throw Error('UNKNOWN');
     }else if(body.action==='dry-place-create'){
       if(r.placeId!==body.commandId)throw Error('UNKNOWN');
     }else if(body.action==='decide-stop'){
       if(r.lotId!==body.lotId||r.reviewId!==body.reviewId||r.decision!==body.decision)throw Error('UNKNOWN');
     }else if(r.lotId!==body.lotId||r.version!==body.expectedVersion+1||('lineId' in body&&r.lineId!==body.lineId))throw Error('UNKNOWN');
     pending.current=null;setFeedback('done');setRevision(v=>v+1);
     if(isPickupCommand(body))return r as PickupReceipt;
    }else if(value.ok===false&&[400,409].includes(response.status)){
     const errors:Record<string,Feedback>={EQUIPMENT_FAULT:'equipmentFault',STOCK_SHORT:'stockShort',DRYING_ACTIVE:'dryingActive',DRY_PLACE_BUSY:'dryingBusy',GENERAL_ACTIVE:'generalActive',INVALID_TARGET:'target',INVALID_INPUT:'invalid',SPLIT_NOT_ALLOWED:'splitDenied',COMMAND_EXPIRED:'expired',WORKER_BUSY:'busyWorker',LOT_BUSY:'busyLot',REVIEW_REQUIRED:'reviewRequired',PAUSE_REQUIRED:'pauseRequired',SHIFT_REQUIRED:'shiftRequired',CLOCK_CONFLICT:'clockConflict',ALREADY_ISSUED:'alreadyIssued',NOT_READY:'notReady',RETIRED_TAG:'retired',INVALID_SHELF:'shelf',WRONG_ORDER:'wrongOrder',NOT_HANDED_OVER:'notIssued',ASSET_ACTIVE:'activeVisit',ARCHIVED:'archived',CLAIM_CLOSED:'claimClosed'};
     blocked.current=value.error==='SHIFT_REQUIRED'?body:null;
     pending.current=null;
     setFeedback(errors[value.error]??'conflict');
     setRevision(v=>v+1);
    }else throw Error('UNKNOWN');
   }catch{if(n===epoch.current)setFeedback('unknown');}
   finally{if(n===epoch.current)busy.current=false;}
 }
 return <Context.Provider value={{view,updateView,pickupIntent,pickupReceipt,feedback:demo?null:feedback,revision,read,
   send:async body=>{if(!pending.current)return execute(body);},retry:async()=>{if(pending.current)return execute(pending.current);},
   clear:()=>{if(!pending.current){setFeedback(null);setPickupIntent(null);setPickupReceipt(null);}},
   resumeAfterShift:async()=>{const body=blocked.current;blocked.current=null;if(body&&!pending.current)return execute(body);}}}>{children}</Context.Provider>;
}
export function useResponsibility(){const v=useContext(Context);if(!v)throw Error('Missing processing context');return v;}
