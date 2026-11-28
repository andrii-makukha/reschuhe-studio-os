import 'server-only';
import {requireLotOffDryer} from './drying-state';
import {createHash} from 'node:crypto';
import type {QualityAction,QualityFact} from '@/processing/queue-contract';
import {PRICING_REPLAY_MS} from '@/service-pricing/pricing-contract';
import type {DataSettings} from '../config/data-settings';
import {one,many,run} from '../customer-workspace/customer-repository';
import {openAccessDatabase,openReadonlyAccessDatabase} from '../database/access-database';
import {createStaffAccess} from '../staff-access/staff-access-service';
import {address,indexed,fail,keys,uuid,type Input} from './lot-request';
import {agreedServices} from './accepted-scope';
import {reviewPending} from './work-review';
import {queueReadyOrder} from '../document-mail/pickup-state';
import {qualityState} from './quality-state';

const note=(v:unknown)=>typeof v==='string'&&v.trim()&&v.trim().length<=400?v.trim():fail('INVALID_INPUT');
const version=(v:unknown,min:number)=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=min&&v<Number.MAX_SAFE_INTEGER?v:fail('INVALID_INPUT');
export function qualityAction(settings:DataSettings,runtimeInstanceId:string,token:string,input:Input,op:QualityAction|'qc-history',clock?:number){
 const history=op==='qc-history', c=history?openReadonlyAccessDatabase(settings):openAccessDatabase(settings);
 try{
  const db=c.sqlite;
  const tx=db.transaction(()=>{
   const now=clock??Date.now(),auth=createStaffAccess(settings,{runtimeInstanceId,now:()=>now});
   const actor=auth.authorizeInTransaction(db,c.environment.datasetId,token,op==='qc-submit'?'processing:work':'processing:quality').employeeId;
   const {root,part,lotId}=address(input.lotId), leaf=indexed(db,root,part);
   if(!leaf?.owner||(op==='qc-submit'&&leaf.owner!==actor))return fail('NOT_AVAILABLE');
   if(op==='qc-history'){
    keys(input,['action','lotId','before']);
    return many<Omit<QualityFact,'lines'>&{selected:string}>(db,`SELECT q.version,q.kind,a.display_name actor,q.occurred_at at,q.reason,q.instruction,q.selected,q.self_reason selfReason
      FROM quality_events q JOIN employee_accounts a ON a.id=q.actor_id WHERE q.root_id=? AND q.part=? AND q.version<? ORDER BY q.version DESC LIMIT 30`,
      root,part,version(input.before??Number.MAX_SAFE_INTEGER-1,1)).map(({selected,...fact})=>({...fact,lines:JSON.parse(selected) as string[]}));
   }
   keys(input,['action','lotId','commandId','expectedVersion','assignmentVersion','scopeKey','detail']);
   const expected=version(input.expectedVersion,0),assignment=version(input.assignmentVersion,1),cmd=input.commandId,key=input.scopeKey;
   if(typeof cmd!=='string'||!uuid.test(cmd)||typeof key!=='string'||!/^[a-f0-9]{64}$/.test(key))return fail('INVALID_INPUT');
   const detail=input.detail===undefined?{}:input.detail;
   if(!detail||typeof detail!=='object'||Array.isArray(detail))return fail('INVALID_INPUT');
   const d=detail as Input;
   keys(d,op==='qc-submit'?[]:op==='qc-pass'?['selfReason']:['selfReason','lines','reason','instruction']);
   const self=d.selfReason===undefined?null:note(d.selfReason);
   if(self!==null)auth.authorizeInTransaction(db,c.environment.datasetId,token,'processing:self-quality');
   const reason=op==='qc-return'?note(d.reason):null,instruction=op==='qc-return'?note(d.instruction):null;
   const lines=op==='qc-return'?d.lines:[];
   if(!Array.isArray(lines)||lines.some(v=>typeof v!=='string'||!uuid.test(v))||new Set(lines).size!==lines.length||(op==='qc-return'&&!lines.length))return fail('INVALID_INPUT');
   const selected=[...lines].sort();
   const fingerprint=createHash('sha256').update(JSON.stringify([op,lotId,expected,assignment,key,self,reason,instruction,selected])).digest('hex');
   if(one(db,'SELECT 1 FROM processing_events WHERE actor_id=? AND command_id=? UNION ALL SELECT 1 FROM treatment_events WHERE actor_id=? AND command_id=?',actor,cmd,actor,cmd))return fail('CONFLICT');
   const receipt={action:op,lotId,version:expected+1,commandId:cmd};
   const old=one<{fingerprint:string;at:number}>(db,'SELECT fingerprint,occurred_at at FROM quality_events WHERE actor_id=? AND command_id=?',actor,cmd);
   if(old){
    if(old.fingerprint!==fingerprint)return fail('CONFLICT');
    if(now<old.at||now-old.at>=PRICING_REPLAY_MS)return fail('COMMAND_EXPIRED');
    return receipt;
   }
   if(one(db,'SELECT 1 FROM work_reviews WHERE actor_id=? AND command_id=?',actor,cmd))return fail('CONFLICT');
   requireLotOffDryer(db,root,part,now);
   if(reviewPending(db,root,part))return fail('REVIEW_REQUIRED');
   const scope=agreedServices(db,leaf.orderId).get(leaf.itemId)??fail('NOT_AVAILABLE');
   const {status,results,at}=qualityState(db,root,part,scope,actor);
   if(assignment!==leaf.version||key!==status.scopeKey||expected!==status.version)return fail('CONFLICT');
   if(now<Math.max(at,leaf.assignedAt))return fail('CLOCK_CONFLICT');
   if(op==='qc-submit'?!status.canSubmit:status.stage!=='review')return fail('CONFLICT');
   if(op!=='qc-submit'&&status.selfReview!==(self!==null))return fail('CONFLICT');
   if(selected.some(id=>!scope.some(s=>s.lineId===id)))return fail('INVALID_INPUT');
   run(db,`INSERT INTO quality_events(root_id,part,assignment_version,version,kind,actor_id,occurred_at,results,selected,reason,instruction,self_reason,command_id,fingerprint)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,root,part,assignment,expected+1,op,actor,now,JSON.stringify(results),JSON.stringify(selected),reason,instruction,self,cmd,fingerprint);
   if(op==='qc-pass')queueReadyOrder(db,leaf.orderId,actor,now);
   return receipt;
  });
  return history?tx.deferred():tx.immediate();
 }finally{c.close();}
}
