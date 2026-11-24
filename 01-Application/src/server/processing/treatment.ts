import 'server-only';
import {requireLotOffDryer} from './drying-state';
import { generalHead } from '../shifts/general-work';
import { createHash } from 'node:crypto';
import type { TreatmentAction, TreatmentFact, TreatmentStatus } from '@/processing/queue-contract';
import { PRICING_REPLAY_MS } from '@/service-pricing/pricing-contract';
import type { DataSettings } from '../config/data-settings';
import { one, many, run, type Sqlite } from '../customer-workspace/customer-repository';
import { createStaffAccess } from '../staff-access/staff-access-service';
import { openAccessDatabase, openReadonlyAccessDatabase } from '../database/access-database';
import { address, indexed, fail, uuid, keys, type Input } from './lot-request';
import { agreedServices } from './accepted-scope';
import { canManage } from './leaves';
import { assertReviewAllowsWork, recordReviewStop, reviewSteps } from './work-review';
import { openTreatmentPredicate } from './treatment-schema';

import { shiftHead } from '../shifts/ledger';
import { stateAfter } from '@/shifts/shift-contract';
import {qualityHead,pendingRedo} from './quality-state';

type Operation = TreatmentAction | 'stop-review' | 'work-history';
type EventRow = { attempt:number; version:number; kind:TreatmentAction; occurred_at:number; worker_id:string };
export function isTreatmentAction(value:unknown): value is Operation {
  return value==='stop-review'||value==='start'||value==='pause'||value==='resume'||value==='finish'||value==='work-history';
}
export function runningOnLot(db:Sqlite, root:string, part:number) {
  return one(db,`SELECT 1 FROM treatment_events t WHERE t.root_id=? AND t.part=? AND ${openTreatmentPredicate} LIMIT 1`,root,part);
}

// Only the permitted leaf is projected. Managers see each contributor, a worker sees their own clock.
export function workOnLot(db:Sqlite, root:string, part:number, actor:string, management:boolean): Record<string,TreatmentStatus> {
  type Row = EventRow & {line_id:string; credit_ms:number; reason:string|null; name:string};
  const rows=many<Row>(db,`SELECT t.line_id,t.attempt,t.version,t.kind,t.occurred_at,t.worker_id,t.credit_ms,t.reason,a.display_name name
    FROM treatment_events t JOIN employee_accounts a ON a.id=t.worker_id
    WHERE t.root_id=? AND t.part=? ORDER BY t.line_id,t.version`,root,part);
  const result: Record<string,TreatmentStatus> = {};
  const contributions=new Map<string,Map<string,TreatmentStatus['workers'][number]>>();
  for (const row of rows) {
    const state=row.kind==='finish'?'finished':row.kind==='pause'?'paused':'running';
    const workers=contributions.get(row.line_id)??new Map<string,TreatmentStatus['workers'][number]>();
    contributions.set(row.line_id,workers);
    if (management || row.worker_id===actor) {
      const worker=workers.get(row.worker_id)??{name:row.name,closedMs:0,activeSince:null};
      worker.closedMs+=row.credit_ms;
      worker.activeSince=state==='running'?row.occurred_at:null;
      workers.set(row.worker_id,worker);
    }
    result[row.line_id]={state,attempt:row.attempt,version:row.version,reason:row.reason,workers:Array.from(workers.values())};
  }
  const head=qualityHead(db,root,part);
  for(const [line,status] of Object.entries(result)){
    if(pendingRedo(head,line,status.version)){status.state='redo';status.attempt++;}
  }
  return result;
}

function serviceHistory(db:Sqlite,root:string,part:number,lineId:string,before:unknown,scope:string|null) {
  if (typeof before!=='number'||!Number.isSafeInteger(before)||before<1) return fail('INVALID_INPUT');
  const where=scope?' AND (t.worker_id=? OR t.actor_id=?)':'';
  return many<TreatmentFact>(db,`SELECT t.version,t.kind action,t.occurred_at at,a.display_name actor,w.display_name performer,
    t.credit_ms creditMs,t.reason,t.quantity,t.attempt FROM treatment_events t
    JOIN employee_accounts a ON a.id=t.actor_id JOIN employee_accounts w ON w.id=t.worker_id
    WHERE t.root_id=? AND t.part=? AND t.line_id=? AND t.version<?`+where+' ORDER BY t.version DESC LIMIT 30',
    root,part,lineId,before,...(scope?[scope,scope]:[])).map(fact=>{
      if(fact.action!=='pause')return fact;
      const review=reviewSteps(db,root,part,lineId,fact.version);
      return review.length?{...fact,review}:fact;
    });
}
export function treatmentAction(settings:DataSettings,runtimeInstanceId:string,token:string,input:Input,op:Operation,clock?:number) {
  const history=op==='work-history';
  const pausing=op==='pause'||op==='stop-review';
  const connection=history?openReadonlyAccessDatabase(settings):openAccessDatabase(settings);
  try {
    const db=connection.sqlite, dataset=connection.environment.datasetId;
    const transaction=db.transaction(()=>{
      const now=clock??Date.now();
      const auth=createStaffAccess(settings,{runtimeInstanceId,now:()=>now});
      const actor=auth.authorizeInTransaction(db,dataset,token,history?'processing:read':'processing:work').employeeId;
      keys(input,history?['action','lotId','lineId','before']:
        ['action','lotId','lineId','commandId','expectedVersion','assignmentVersion',...(pausing?['reason']:[])]);
      const {root,part,lotId}=address(input.lotId);
      const lineId=input.lineId;
      if(typeof lineId!=='string'||!uuid.test(lineId))return fail('INVALID_INPUT');
      const leaf=indexed(db,root,part);
      if(!leaf||!leaf.owner)return fail('NOT_AVAILABLE');
      if(leaf.owner!==actor){
        if(!canManage(db,actor)||(!history&&op!=='pause'))return fail('NOT_AVAILABLE');
        if(!history)auth.authorizeInTransaction(db,dataset,token,'processing:pause-others');
      }
      const services=agreedServices(db,leaf.orderId).get(leaf.itemId);
      if(!services?.some(service=>service.lineId===lineId))return fail('NOT_AVAILABLE');
      if(history)return serviceHistory(db,root,part,lineId,input.before??Number.MAX_SAFE_INTEGER,canManage(db,actor)?null:actor);
      const expected=input.expectedVersion, assignment=input.assignmentVersion, cmd=input.commandId;
      if(typeof expected!=='number'||!Number.isSafeInteger(expected)||expected<0||expected>=Number.MAX_SAFE_INTEGER||
        typeof assignment!=='number'||!Number.isSafeInteger(assignment)||assignment<1||typeof cmd!=='string'||!uuid.test(cmd))return fail('INVALID_INPUT');
      const reason=pausing&&typeof input.reason==='string'?input.reason.trim():null;
      if(pausing&&(!reason||reason.length>400))return fail('INVALID_INPUT');
      const fingerprint=createHash('sha256').update(JSON.stringify([op,lotId,lineId,assignment,expected,reason])).digest('hex');
      if(one(db,'SELECT 1 FROM processing_events WHERE actor_id=? AND command_id=? UNION ALL SELECT 1 FROM quality_events WHERE actor_id=? AND command_id=?',actor,cmd,actor,cmd))return fail('CONFLICT');
      const previous=one<{fingerprint:string;version:number;occurred_at:number}>(db,
        'SELECT fingerprint,version,occurred_at FROM treatment_events WHERE actor_id=? AND command_id=?',actor,cmd);
      const receipt={action:op,lotId,lineId,commandId:cmd,version:expected+1};
      if(previous){
        if(previous.fingerprint!==fingerprint)return fail('CONFLICT');
        if(now<previous.occurred_at||now-previous.occurred_at>=PRICING_REPLAY_MS)return fail('COMMAND_EXPIRED');
        return receipt;
      }
      if(one(db,"SELECT 1 FROM work_reviews WHERE actor_id=? AND command_id=?",actor,cmd))return fail('CONFLICT');
      requireLotOffDryer(db,root,part,now);
      assertReviewAllowsWork(db,root,part,now);
      const last=one<EventRow>(db,'SELECT attempt,version,kind,occurred_at,worker_id FROM treatment_events WHERE root_id=? AND part=? AND line_id=? ORDER BY version DESC LIMIT 1',root,part,lineId);
      if(assignment!==leaf.version||expected!==(last?.version??0))return fail('NOT_AVAILABLE');
      const opening=op==='start'||op==='resume';
      const head=qualityHead(db,root,part);
      if(head&&head.kind!=='qc-return')return fail('CONFLICT');
      const redo=last?.kind==='finish'&&pendingRedo(head,lineId,last.version);
      if((op==='start' && last && !redo)||(op==='resume'&&last?.kind!=='pause')||
        (!opening&&(!last||!['start','resume'].includes(last.kind))))return fail('CONFLICT');
      if(now<Math.max(leaf.assignedAt,last?.occurred_at??0,head?.occurred_at??0))return fail('CLOCK_CONFLICT');
      if(opening){
        const shift=shiftHead(db,actor);
        if(stateAfter(shift?.action)!=='working')return fail('SHIFT_REQUIRED');
        const general=generalHead(db,actor);
        if(now<Math.max(shift!.at,general.at))return fail('CLOCK_CONFLICT');
        if(general.category)return fail('GENERAL_ACTIVE');
        if(runningOnLot(db,root,part))return fail('LOT_BUSY');
        if(one(db,`SELECT 1 FROM treatment_events t WHERE t.worker_id=? AND ${openTreatmentPredicate} LIMIT 1`,actor))return fail('WORKER_BUSY');
        if(one(db,'SELECT 1 FROM treatment_events WHERE worker_id=? AND occurred_at>? LIMIT 1',actor,now) ||
           one(db,'SELECT 1 FROM treatment_events WHERE root_id=? AND part=? AND occurred_at>? LIMIT 1',root,part,now))return fail('CLOCK_CONFLICT');
      }
      const qty=part===0?leaf.quantity:one<{qty:number}>(db,
        "SELECT CASE ? WHEN 1 THEN first_qty ELSE second_qty END qty FROM processing_events WHERE root_id=? AND part=0 AND kind='split'",part,root)?.qty;
      if(!qty)return fail('NOT_AVAILABLE');
      const worker=opening?actor:last!.worker_id;
      run(db,`INSERT INTO treatment_events(root_id,part,assignment_version,line_id,version,attempt,kind,actor_id,worker_id,
        occurred_at,credit_ms,quantity,reason,command_id,fingerprint) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        root,part,assignment,lineId,expected+1,redo?last!.attempt+1:(last?.attempt??1),pausing?'pause':op,actor,worker,now,opening?0:now-last!.occurred_at,qty,reason,cmd,fingerprint);
      if(op==='stop-review')recordReviewStop(db,root,part,lineId,expected+1,actor,now,reason!,cmd,fingerprint);
      return receipt;
    });
    return history?transaction.deferred():transaction.immediate();
  } finally { connection.close(); }
}
