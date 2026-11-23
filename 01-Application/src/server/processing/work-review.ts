import 'server-only';
import { createHash } from 'node:crypto';
import type { WorkReview, WorkReviewStep } from '@/processing/queue-contract';
import { PRICING_REPLAY_MS } from '@/service-pricing/pricing-contract';
import type { DataSettings } from '../config/data-settings';
import { many, one, run, type Sqlite } from '../customer-workspace/customer-repository';
import { openAccessDatabase } from '../database/access-database';
import { createStaffAccess } from '../staff-access/staff-access-service';
import { address, fail, indexed, keys, uuid, type Input } from './lot-request';

type Head = { id:number; kind:WorkReviewStep['kind']; line_id:string; pause_version:number; occurred_at:number };

function latest(db:Sqlite, root:string, part:number) {
  return one<Head>(db,'SELECT id,kind,line_id,pause_version,occurred_at FROM work_reviews WHERE root_id=? AND part=? ORDER BY id DESC LIMIT 1',root,part);
}
export function reviewPending(db:Sqlite, root:string, part:number) {
  const head=latest(db,root,part);
  return !!head && head.kind!=='release';
}
export function assertReviewAllowsWork(db:Sqlite, root:string, part:number, now:number) {
  const head=latest(db,root,part);
  if(!head)return;
  if(head.kind!=='release')fail('REVIEW_REQUIRED');
  if(now<head.occurred_at)fail('CLOCK_CONFLICT');
}
export function reviewSteps(db:Sqlite, root:string, part:number, line:string, version:number) {
  return many<WorkReviewStep>(db,`SELECT r.kind,r.note,r.occurred_at at,a.display_name actor
    FROM work_reviews r JOIN employee_accounts a ON a.id=r.actor_id
    WHERE r.root_id=? AND r.part=? AND r.line_id=? AND r.pause_version=? ORDER BY r.id`,root,part,line,version);
}
export function readWorkReview(db:Sqlite, root:string, part:number, actor:string):WorkReview|undefined {
  const head=latest(db,root,part);
  if (!head) return;
  const steps=reviewSteps(db,root,part,head.line_id,head.pause_version);
  const requester=one<{actor_id:string}>(db,"SELECT actor_id FROM work_reviews WHERE root_id=? AND part=? AND line_id=? AND pause_version=? AND kind='stopped'",root,part,head.line_id,head.pause_version);
  return {id:head.id,lineId:head.line_id,kind:head.kind,requestedByMe:requester?.actor_id===actor,steps};
}
export function recordReviewStop(db:Sqlite, root:string, part:number, line:string, version:number, actor:string, now:number, reason:string, cmd:string, fingerprint:string) {
  run(db,`INSERT INTO work_reviews(root_id,part,line_id,pause_version,kind,actor_id,occurred_at,note,command_id,fingerprint)
    VALUES(?,?,?,?,'stopped',?,?,?,?,?)`,root,part,line,version,actor,now,reason,cmd,fingerprint);
}
export function decideWorkReview(settings:DataSettings, instance:string, token:string, input:Input, clock?:number) {
  const connection=openAccessDatabase(settings);
  try {
    const db=connection.sqlite;
    return db.transaction(()=>{
      const now=clock??Date.now();
      const auth=createStaffAccess(settings,{runtimeInstanceId:instance,now:()=>now});
      const actor=auth.authorizeInTransaction(db,connection.environment.datasetId,token,'processing:review-stop').employeeId;
      keys(input,['action','lotId','reviewId','decision','note','commandId']);
      const {root,part,lotId}=address(input.lotId);
      const {reviewId,decision,commandId}=input;
      const note=typeof input.note==='string'?input.note.trim():'';
      if(typeof reviewId!=='number'||!Number.isSafeInteger(reviewId)||reviewId<1||
        (decision!=='await-client'&&decision!=='release')||!note||note.length>400||
        typeof commandId!=='string'||!uuid.test(commandId))return fail('INVALID_INPUT');
      const fingerprint=createHash('sha256').update(JSON.stringify([lotId,reviewId,decision,note])).digest('hex');
      const prior=one<{fingerprint:string;occurred_at:number}>(db,'SELECT fingerprint,occurred_at FROM work_reviews WHERE actor_id=? AND command_id=?',actor,commandId);
      const receipt={action:'decide-stop',lotId,reviewId,decision,commandId};
      if(prior) {
        if(prior.fingerprint!==fingerprint)return fail('CONFLICT');
        if(now<prior.occurred_at||now-prior.occurred_at>=PRICING_REPLAY_MS)return fail('COMMAND_EXPIRED');
        return receipt;
      }
      if(one(db,`SELECT 1 FROM processing_events WHERE actor_id=? AND command_id=? UNION ALL
        SELECT 1 FROM treatment_events WHERE actor_id=? AND command_id=? UNION ALL
        SELECT 1 FROM quality_events WHERE actor_id=? AND command_id=?`,actor,commandId,actor,commandId,actor,commandId))return fail('CONFLICT');
      const head=latest(db,root,part);
      if(!indexed(db,root,part)?.owner||!head||head.id!==reviewId||head.kind==='release'||
        (head.kind==='await-client'&&decision!=='release'))return fail('CONFLICT');
      if(now<head.occurred_at)return fail('CLOCK_CONFLICT');
      if(one(db,"SELECT 1 FROM work_reviews WHERE root_id=? AND part=? AND line_id=? AND pause_version=? AND kind='stopped' AND actor_id=?",root,part,head.line_id,head.pause_version,actor))return fail('SELF_REVIEW');
      run(db,`INSERT INTO work_reviews(root_id,part,line_id,pause_version,kind,actor_id,occurred_at,note,command_id,fingerprint)
        VALUES(?,?,?,?,?,?,?,?,?,?)`,root,part,head.line_id,head.pause_version,decision,actor,now,note,commandId,fingerprint);
      return receipt;
    }).immediate();
  } finally { connection.close(); }
}
