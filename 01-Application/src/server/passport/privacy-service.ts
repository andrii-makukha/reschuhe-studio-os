import 'server-only';
import type { PhotoRequestRecord, PrivacyDecision } from '@/passport/privacy-contract';
import { one,many,type Sqlite } from '../customer-workspace/customer-repository';
import type { DataSettings } from '../config/data-settings';
import { openAccessDatabase,openReadonlyAccessDatabase } from '../database/access-database';
import { createStaffAccess } from '../staff-access/staff-access-service';
import { keys,uuid,fail,type Input } from '../processing/lot-request';

const id=(v:unknown)=>typeof v==='string'&&uuid.test(v)?v:fail('INVALID_INPUT');
const claimQuery=(visitColumn:'?'|'r.visit_id'='?')=>`SELECT c.code FROM aftercare_claims c JOIN pickup_handovers h ON h.id=c.handover_id
 JOIN pickup_tags t ON t.id=h.tag_id WHERE t.root_id=${visitColumn} AND t.part=0
 AND NOT EXISTS(SELECT 1 FROM aftercare_decisions d WHERE d.claim_id=c.id) ORDER BY c.id`;
function records(db:Sqlite,where:string,...values:(string|number)[]):PhotoRequestRecord[] {
  const rows=many<Omit<PhotoRequestRecord,'photos'|'claims'|'decisions'>>(db,`SELECT r.id,r.visit_id visitId,
    o.display_number orderNumber,a.display_number assetNumber,e.display_name actor,r.created_at createdAt
    FROM photo_requests r JOIN work_lots w ON w.id=r.visit_id JOIN orders o ON o.id=w.order_id
    JOIN assets a ON a.id=w.asset_id JOIN employee_accounts e ON e.id=r.actor_id `+where,...values);
  return rows.map(row=>({...row,
    photos:many<PhotoRequestRecord['photos'][number]>(db,`SELECT p.id,p.stage,p.angle,p.caption FROM photo_request_items i
      JOIN visit_photos p ON p.id=i.photo_id WHERE i.request_id=? ORDER BY p.created_at,p.id`,row.id),
    claims:many<{code:string}>(db,claimQuery(),row.visitId).map(c=>c.code),
    decisions:many<PhotoRequestRecord['decisions'][number]>(db,`SELECT d.action,d.reason,d.version,d.created_at at,e.display_name actor
      FROM photo_request_decisions d JOIN employee_accounts e ON e.id=d.actor_id WHERE d.request_id=? ORDER BY d.version`,row.id)}));
}
// Queue membership follows the claim journal, so closing the last claim releases a deferred request immediately.
const pending=`NOT EXISTS(SELECT 1 FROM photo_request_decisions d WHERE d.request_id=r.id AND d.action IN ('approve','retain'))`;
export function privacyAction(settings:DataSettings,instance:string,token:string,input:Input) {
  const op=input.action;
  if(op!=='list'&&op!=='queue'&&op!=='open'&&op!=='decide')return fail('INVALID_INPUT');
  const write=op==='open'||op==='decide';
  const c=write?openAccessDatabase(settings):openReadonlyAccessDatabase(settings);
  try {
    const db=c.sqlite,tx=db.transaction(()=>{
      const auth=createStaffAccess(settings,{runtimeInstanceId:instance});
      const actor=auth.authorizeInTransaction(db,c.environment.datasetId,token,
        op==='queue'||op==='decide'?'privacy:review':'privacy:request').employeeId;
      if(op==='queue') {
        keys(input,['action','offset']);
        const offset=input.offset??0;
        if(typeof offset!=='number'||!Number.isSafeInteger(offset)||offset<0)return fail('INVALID_INPUT');
        const waiting=`EXISTS(SELECT 1 FROM photo_request_decisions d WHERE d.request_id=r.id AND d.action='defer')
          AND EXISTS(${claimQuery('r.visit_id')})`;
        return records(db,`WHERE ${pending} ORDER BY (${waiting}),r.created_at,r.id LIMIT 26 OFFSET ?`,offset);
      }
      const visit=id(input.visitId);
      if(!one(db,"SELECT 1 FROM work_lots w JOIN orders o ON o.id=w.order_id WHERE w.id=? AND w.mode='individual' AND o.lifecycle<>'Draft'",visit))return fail('NOT_AVAILABLE');
      if(op==='list'){keys(input,['action','visitId']);return records(db,'WHERE r.visit_id=? ORDER BY r.created_at DESC,r.id',visit);}
      const command=id(input.commandId);
      if(op==='open'){
        keys(input,['action','visitId','commandId']);
        const prior=one<{visit_id:string;actor_id:string}>(db,'SELECT visit_id,actor_id FROM photo_requests WHERE id=?',command);
        if(prior)return prior.visit_id===visit&&prior.actor_id===actor?{id:command}:fail('CONFLICT');
        if(one(db,'SELECT 1 FROM photo_requests r WHERE r.visit_id=? AND '+pending,visit))return fail('CONFLICT');
        db.prepare('INSERT INTO photo_requests VALUES(?,?,?,?)').run(command,visit,actor,Date.now());
        const items=db.prepare('INSERT INTO photo_request_items SELECT ?,id FROM visit_photos WHERE visit_id=?').run(command,visit);
        if(!items.changes)return fail('NOT_AVAILABLE');
        return {id:command};
      }
      keys(input,['action','visitId','commandId','requestId','version','decision','reason']);
      const requestId=id(input.requestId),version=input.version,decision=input.decision,reason=input.reason;
      if(typeof version!=='number'||!Number.isSafeInteger(version)||version<0||
        (decision!=='approve'&&decision!=='retain'&&decision!=='defer')||
        typeof reason!=='string'||!reason.trim()||reason.length>500||/[\p{Cc}\p{Cs}]/u.test(reason))return fail('INVALID_INPUT');
      if(!one(db,'SELECT 1 FROM photo_requests WHERE id=? AND visit_id=?',requestId,visit))return fail('NOT_AVAILABLE');
      const params=[command,requestId,version+1,decision,actor,reason.trim()] as const;
      if(one(db,'SELECT 1 FROM photo_request_decisions WHERE id=? AND request_id=? AND version=? AND action=? AND actor_id=? AND reason=?',...params))return {id:requestId};
      const last=one<{version:number;action:PrivacyDecision}>(db,'SELECT version,action FROM photo_request_decisions WHERE request_id=? ORDER BY version DESC LIMIT 1',requestId);
      if((last?.version??0)!==version||(last&&last.action!=='defer')||one(db,'SELECT 1 FROM photo_request_decisions WHERE id=?',command))return fail('CONFLICT');
      const claim=!!one(db,claimQuery(),visit);
      if((decision==='defer'&&!claim)||(decision==='approve'&&claim)||(decision==='defer'&&last?.action==='defer'))return fail('CONFLICT');
      db.prepare('INSERT INTO photo_request_decisions VALUES(?,?,?,?,?,?,?)').run(...params,Date.now());
      return {id:requestId};
    });
    return write?tx.immediate():tx.deferred();
  }finally{c.close();}
}
