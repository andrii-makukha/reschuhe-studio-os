import {costAction} from '../costing/service';
import {stockAction} from '../inventory/stock';
import 'server-only';
import {requireLotOffDryer} from './drying-state';
import {dryingAction} from './drying';
import { createHash } from 'node:crypto';
import type { LotAction, LotReceipt, ResponsibilityEvent, Target } from '@/processing/queue-contract';
import { PRICING_REPLAY_MS } from '@/service-pricing/pricing-contract';
import { createStaffAccess } from '../staff-access/staff-access-service';
import { openAccessDatabase, openReadonlyAccessDatabase } from '../database/access-database';
import type { DataSettings } from '../config/data-settings';
import { one, many, run } from '../customer-workspace/customer-repository';
import { agreedServices, orderProcessingSummary } from './accepted-scope';
import { keys, uuid, address, indexed, fail, type Input } from './lot-request';
import { treatmentAction, isTreatmentAction, runningOnLot } from './treatment';
import { qualityAction } from './quality';
import { decideWorkReview, reviewPending } from './work-review';
import { qualityHead } from './quality-state';
import { isAftercareAction } from '@/pickup/aftercare-contract';
import { aftercareAction } from '../pickup/aftercare-service';
import { isPickupAction } from '@/pickup/pickup-contract';
import { pickupAction } from '../pickup/pickup-service';
import { eligible, canManage } from './leaves';

export function processingAction(settings:DataSettings,runtimeInstanceId:string,token:string,input:Input,clock?:number){
 const op=input.action;
 if(op==='cost-overhead'||op==='cost-set-overhead'||op==='cost-rate'||op==='cost-order'||op==='cost-orders'||op==='cost-workers')return costAction(settings,runtimeInstanceId,token,input,clock);
 if(op==='equipment-history'||op==='equipment-create'||op==='equipment-fault'||op==='equipment-repair'||op==='inventory-view'||op==='material-profile'||op==='material-create'||op==='material-receive'||op==='material-count'||op==='material-use'||op==='stock-history')return stockAction(settings,runtimeInstanceId,token,input,clock);
 if(op==='dry-place-create'||op==='dry-start'||op==='dry-end')return dryingAction(settings,runtimeInstanceId,token,input,clock);
 if(op==='decide-stop')return decideWorkReview(settings,runtimeInstanceId,token,input,clock);
 if(isAftercareAction(op))return aftercareAction(settings,runtimeInstanceId,token,input,op,clock);
 if(isPickupAction(op))return pickupAction(settings,runtimeInstanceId,token,input,op,clock);
 if(op==='qc-history'||op==='qc-submit'||op==='qc-pass'||op==='qc-return')return qualityAction(settings,runtimeInstanceId,token,input,op,clock);
 if(isTreatmentAction(op))return treatmentAction(settings,runtimeInstanceId,token,input,op,clock);
 const now=clock??Date.now();
 if(op!=='progress'&&op!=='targets'&&op!=='history'&&op!=='claim'&&op!=='assign'&&op!=='transfer'&&op!=='split')return fail('INVALID_INPUT');
 const read=op==='progress'||op==='targets'||op==='history';
 const c=read?openReadonlyAccessDatabase(settings):openAccessDatabase(settings);
 try{
  const db=c.sqlite, auth=createStaffAccess(settings,{runtimeInstanceId,now:()=>now});
  const tx=db.transaction(()=>{
   const actor=auth.authorizeInTransaction(db,c.environment.datasetId,token,op==='progress'?'orders:read':op==='targets'?'processing:assign':op==='history'?'processing:read':`processing:${op}`).employeeId;

   if(op==='progress'){
    keys(input,['action','orderId']);const id=input.orderId;
    if(typeof id!=='string'||!uuid.test(id))return fail('INVALID_INPUT');
    const order=one<{kind:'B2C'|'B2B'}>(db,"SELECT kind FROM orders WHERE id=? AND lifecycle='Accepted'",id);
    if(!order)return fail('NOT_AVAILABLE');
    auth.authorizeInTransaction(db,c.environment.datasetId,token,order.kind==='B2C'?'customers:read':'organizations:read');
    return orderProcessingSummary(db,id);
   }
   const {root,part,lotId}=address(input.lotId);
   const leaf=indexed(db,root,part);
   if(op==='targets'){
    keys(input,['action','lotId']);if(!leaf)return fail('NOT_AVAILABLE');
    return many<Target>(db,'SELECT a.id,a.display_name name'+eligible+' AND a.id IS NOT ? ORDER BY a.display_name,a.id',leaf.owner);
   }
   if(op==='history'){
    keys(input,['action','lotId','before']);
    if(!leaf||(!canManage(db,actor)&&leaf.owner!==actor&&leaf.owner!==null))return fail('NOT_AVAILABLE');
    agreedServices(db,leaf.orderId);
    const before=input.before??Number.MAX_SAFE_INTEGER;
    if(typeof before!=='number'||!Number.isSafeInteger(before)||before<1)return fail('INVALID_INPUT');
    // The manager sees all assignments; a current worker sees only their own participation.
    const scoped=canManage(db,actor)?'':' AND (h.actor_id=@actor OR h.to_id=@actor OR h.from_id=@actor)';
    const args={root,part,before,...(scoped?{actor}:{})};
    const origin=part!==0?one<{first:number;second:number;at:number}>(db,"SELECT first_qty first,second_qty second,occurred_at at FROM processing_events WHERE root_id=? AND part=0 AND kind='split'",root):null;
    const events=db.prepare(`SELECT h.version,h.kind action,h.occurred_at at,a.display_name actor,f.display_name fromName,
      t.display_name toName,h.reason,h.first_qty first,h.second_qty second FROM processing_events h JOIN employee_accounts a ON a.id=h.actor_id
      LEFT JOIN employee_accounts f ON f.id=h.from_id LEFT JOIN employee_accounts t ON t.id=h.to_id
      WHERE h.root_id=@root AND h.part=@part AND h.version<@before`+scoped+' ORDER BY h.version DESC LIMIT 30').all(args) as ResponsibilityEvent[];
    return {events,origin:origin??null};
   }
   keys(input,['action','lotId','commandId','expectedVersion',...(op==='transfer'?['targetId','reason']:op==='assign'?['targetId']:op==='split'?['first','second']:[])]);
   const expected=input.expectedVersion, cmd=input.commandId;
   if(typeof expected!=='number'||!Number.isSafeInteger(expected)||expected<0||expected>=Number.MAX_SAFE_INTEGER||typeof cmd!=='string'||!uuid.test(cmd))return fail('INVALID_INPUT');
   const target=op==='claim'?actor:op==='split'?null:input.targetId;
   if(op!=='split'&&(typeof target!=='string'||!uuid.test(target)))return fail('INVALID_TARGET');
   const reason=op==='transfer'&&typeof input.reason==='string'?input.reason.trim():null;
   if(op==='transfer'&&(!reason||reason.length>400))return fail('INVALID_INPUT');
   const first=op==='split'?input.first:null,second=op==='split'?input.second:null;
   if(op==='split'&&(!Number.isSafeInteger(first)||!Number.isSafeInteger(second)||Number(first)<=0||Number(second)<=0))return fail('INVALID_INPUT');
   const fingerprint=createHash('sha256').update(JSON.stringify([op,lotId,expected,target,reason,first,second])).digest('hex');
   if(one(db,'SELECT 1 FROM treatment_events WHERE actor_id=? AND command_id=? UNION ALL SELECT 1 FROM quality_events WHERE actor_id=? AND command_id=?',actor,cmd,actor,cmd))return fail('CONFLICT');
   const old=one<{fingerprint:string;occurred_at:number;version:number}>(db,'SELECT fingerprint,occurred_at,version FROM processing_events WHERE actor_id=? AND command_id=?',actor,cmd);
   if(old){
    if(old.fingerprint!==fingerprint)return fail('CONFLICT');
    if(op==='claim'&&leaf?.owner!==actor&&!canManage(db,actor))return fail('NOT_AVAILABLE');
    if(now<old.occurred_at||now-old.occurred_at>=PRICING_REPLAY_MS)return fail('COMMAND_EXPIRED');
    return {commandId:cmd,lotId,action:op,version:old.version} satisfies LotReceipt;
   }
   if(!leaf||leaf.version!==expected)return fail('NOT_AVAILABLE');
   agreedServices(db,leaf.orderId);
   const qc=qualityHead(db,root,part);
   if(op==='transfer' && qc && (qc.kind!=='qc-return'||now<qc.occurred_at))return fail('CONFLICT');
   if(one(db,'SELECT 1 FROM work_reviews WHERE actor_id=? AND command_id=?',actor,cmd))return fail('CONFLICT');
   requireLotOffDryer(db,root,part,now);
   if(reviewPending(db,root,part))return fail('REVIEW_REQUIRED');
   if(op==='transfer' && runningOnLot(db,root,part))return fail('PAUSE_REQUIRED');
   if(op==='split'){
    if(part!==0||leaf.mode!=='group'||leaf.owner||leaf.version!==0||Number(first)+Number(second)!==leaf.quantity)return fail('SPLIT_NOT_ALLOWED');
   }else{
    if((op==='transfer')!==!!leaf.owner || target===leaf.owner)return fail('NOT_AVAILABLE');
    if(!one(db,'SELECT a.id'+eligible+' AND a.id=?',target as string))return fail('INVALID_TARGET');
   }
   run(db,'INSERT INTO processing_events(root_id,part,version,kind,actor_id,command_id,fingerprint,occurred_at,from_id,to_id,reason,first_qty,second_qty) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
    root,part,expected+1,op,actor,cmd,fingerprint,now,leaf.owner,target as string|null,reason,first as number|null,second as number|null);
   return {commandId:cmd,lotId,action:op as LotAction,version:expected+1} satisfies LotReceipt;
  });
  return read?tx.deferred():tx.immediate();
 } finally { c.close(); }
}
