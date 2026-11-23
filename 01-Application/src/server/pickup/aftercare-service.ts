import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import type { AftercareAction, VisitReference } from '@/pickup/aftercare-contract';
import { defectFields } from '../order-workspace/order-validation';
import { validShelfChoice, zoneOf } from '@/pickup/reception-shelves';
import { validTag, type PickupReceipt } from '@/pickup/pickup-contract';
import type { AccessPermission } from '@/staff-access/access-contract';
import type { DataSettings } from '../config/data-settings';
import { accountRow, one, run, type Sqlite } from '../customer-workspace/customer-repository';
import { openAccessDatabase, openReadonlyAccessDatabase } from '../database/access-database';
import { assetRow, characteristics, orderRow } from '../order-workspace/order-repository';
import { createOrderWorkspace } from '../order-workspace/order-service';
import { fail, keys, uuid, type Input } from '../processing/lot-request';
import { createStaffAccess } from '../staff-access/staff-access-service';
import { findTag } from './pickup-service';
import { priorPickupCommand, savePickupCommand } from './pickup-command';
import { aftercareView, claimCount, handedSource, latestVisit, type HandedSource } from './aftercare-records';

const claimCode = (v:unknown):string => {
  if(typeof v!=='string' || !/^RK-\d{6,12}$/.test(v) || Number(v.slice(3))<1 ||
     String(Number(v.slice(3))).padStart(6,'0')!==v.slice(3)) return fail('INVALID_INPUT');
  return v;
};
function note(value:unknown,required=true) {
  if(typeof value!=='string' || value.length>1000) return fail('INVALID_INPUT');
  const text=value.replace(/\r\n?/g,'\n').trim();
  if((required&&!text)||/[\p{Cc}\p{Cs}]/u.test(text.replaceAll('\n',''))) return fail('INVALID_INPUT');
  return text;
}
function unsigned(value:unknown) {
  return typeof value==='number' && Number.isSafeInteger(value) && value>=0 ? value : fail('INVALID_INPUT');
}
function getOpenClaim(db:Sqlite,source:HandedSource,code:string,now:number) {
  const result=one<{id:number;opened:number;decision:number|null;visit:number|null;visitAt:number|null}>(db,`
    SELECT c.id,c.opened_at opened,d.claim_id decision,v.new_tag_id visit,v.created_at visitAt FROM aftercare_claims c
    LEFT JOIN aftercare_decisions d ON d.claim_id=c.id LEFT JOIN return_visits v ON v.claim_id=c.id
    WHERE c.code=? AND c.handover_id=?`,code,source.handoverId);
  if(!result) return fail('NOT_AVAILABLE');
  if(result.decision!==null) return fail('CLAIM_CLOSED');
  if(now<result.opened || (result.visitAt!==null&&now<result.visitAt)) return fail('CLOCK_CONFLICT');
  return result;
}

type Connection={sqlite:Sqlite;environment:{datasetId:string}};
function registerVisit(settings:DataSettings,runtimeInstanceId:string,connection:Connection,token:string,actor:string,now:number,
  source:HandedSource,latestTag:string,condition:string,claim:string|null,shelf:string,location:ReturnType<typeof defectFields>):VisitReference {
  const db=connection.sqlite;
  const latest=latestVisit(db,source);
  if(latest.issuedAt===null) return fail('ASSET_ACTIVE');
  if(latest.tag!==latestTag) return fail('CONFLICT');
  if(now<latest.issuedAt) return fail('CLOCK_CONFLICT');
  if(accountRow(db,source.accountId,source.kind).status!=='active') return fail('ARCHIVED');
  const complaint=claim?getOpenClaim(db,source,claim,now):null;
  if(complaint?.visit) return fail('CONFLICT');
  const passport=assetRow(db,source.accountId,source.kind,source.assetId!);
  const orders=createOrderWorkspace(settings,{runtimeInstanceId,now:()=>now},connection);
  const draft=orders.createDraft(token,{accountId:source.accountId,kind:source.kind,commandId:randomUUID()});
  orders.addItem(token,{id:draft.orderId,expectedVersion:draft.version,mode:'existing',assetId:passport.id,
    quantity:1,unit:passport.unit,identityConfirmed:true,...characteristics(passport),...location,conditionNote:condition,commandId:randomUUID()});
  const review=orders.reviewOrder(token,{id:draft.orderId});
  const visit=orders.registerOrder(token,{id:draft.orderId,expectedVersion:review.versions.order,
    expectedCustomerVersion:review.versions.customer,reviewDigest:review.reviewDigest,
    intakeShelves:{[review.order.items[0]!.id]:shelf},commandId:randomUUID()});
  const tag=one<{id:number;code:string}>(db,`SELECT t.id,t.code FROM pickup_tags t JOIN work_lots w ON w.id=t.root_id
    WHERE w.order_id=? AND w.asset_id=? AND t.part=0`,visit.orderId,passport.id);
  if(!visit.number || !tag) throw Error('INCOMPLETE_VISIT');
  run(db,'INSERT INTO return_visits(new_tag_id,handover_id,claim_id,created_by,created_at) VALUES(?,?,?,?,?)',
    tag.id,source.handoverId,complaint?.id??null,actor,now);
  return {orderId:visit.orderId,number:visit.number,tag:tag.code};
}

export function aftercareAction(settings:DataSettings,runtimeInstanceId:string,token:string,input:Input,action:AftercareAction,clock?:number) {
  const read=action==='aftercare-get';
  const connection=read?openReadonlyAccessDatabase(settings):openAccessDatabase(settings);
  try {
    const db=connection.sqlite;
    const transaction=db.transaction(()=>{
      const now=clock??Date.now();
      const auth=createStaffAccess(settings,{runtimeInstanceId,now:()=>now});
      const authorize=(p:AccessPermission)=>auth.authorizeInTransaction(db,connection.environment.datasetId,token,p);
      const actor=authorize(action==='aftercare-close'?'aftercare:resolve':read?'pickup:read':'aftercare:open').employeeId;
      authorize('orders:read');
      if(action==='aftercare-visit') for(const p of ['orders:create','orders:update','orders:register','assets:select','pickup:place'] as const) authorize(p);
      const extra={ 'aftercare-get':['before'], 'aftercare-visit':['commandId','latestTag','verified','condition','claim','shelf','defectZone','defectSide','defects'],
        'aftercare-claim':['commandId','reason','quantity','expectedCount'], 'aftercare-close':['commandId','claim','outcome'] };
      keys(input,['action','orderId','tag',...extra[action]]);
      if(typeof input.orderId!=='string'||!uuid.test(input.orderId)) return fail('INVALID_INPUT');
      const tag=findTag(db,input.tag);
      const order=orderRow(db,tag.orderId);
      authorize(order.kind==='B2C'?'customers:read':'organizations:read');
      if(order.id!==input.orderId) return fail('WRONG_ORDER');
      const source=handedSource(db,tag.id);
      if(read) {
        const before=input.before===undefined?Number.MAX_SAFE_INTEGER:Number(claimCode(input.before).slice(3));
        return aftercareView(db,source,before);
      }
      const id=input.commandId;
      if(typeof id!=='string'||!uuid.test(id)) return fail('INVALID_INPUT');
      const reason=action==='aftercare-claim'?note(input.reason):'';
      const outcome=action==='aftercare-close'?note(input.outcome):'';
      const quantity=action==='aftercare-claim'?unsigned(input.quantity):0;
      const expected=action==='aftercare-claim'?unsigned(input.expectedCount):0;
      const claim=action==='aftercare-close'||(action==='aftercare-visit'&&input.claim!=null)?claimCode(input.claim):null;
      const condition=action==='aftercare-visit'?note(input.condition,false).replaceAll('\n',' '):'';
      const latest=action==='aftercare-visit'?input.latestTag:'';
      if(typeof latest!=='string'||(action==='aftercare-visit'&&(!validTag(latest)||input.verified!==true))) return fail('INVALID_INPUT');
      if(action==='aftercare-claim' && (quantity<1||quantity>source.quantity)) return fail('INVALID_INPUT');
      const terms:unknown[]=[action,source.orderId,tag.code,reason,outcome,quantity,expected,claim,condition,latest];
      const location:ReturnType<typeof defectFields>=action==='aftercare-visit'?defectFields(input):{};
      if(action==='aftercare-visit' && ('shelf' in input || 'defectZone' in input || 'defectSide' in input))
        terms.push(input.shelf,location.defectZone??null,location.defectSide??null);
      if (location.defects!==undefined) terms.push(location.defects);
      const fingerprint=createHash('sha256').update(JSON.stringify(terms)).digest('hex');
      const prior=priorPickupCommand(db,actor,id,fingerprint,now);
      if(prior) return prior;
      if(now<source.issuedAt) return fail('CLOCK_CONFLICT');
      const receipt:PickupReceipt={action,commandId:id,orderId:source.orderId,tag:tag.code,code:''};
      if(action==='aftercare-visit') {
        if(!condition || typeof input.shelf!=='string' || !validShelfChoice(input.shelf))return fail('INVALID_INPUT');
        if(!zoneOf(input.shelf) && !one(db,'SELECT 1 FROM pickup_locations WHERE code=?',input.shelf))return fail('INVALID_SHELF');
        receipt.visit=registerVisit(settings,runtimeInstanceId,connection,token,actor,now,source,latest,condition,claim,input.shelf,location);
        receipt.code=receipt.visit.number;
      } else if(action==='aftercare-claim') {
        if(claimCount(db,source.handoverId)!==expected) return fail('CONFLICT');
        receipt.code=one<{code:string}>(db,`INSERT INTO aftercare_claims(handover_id,quantity,reason,opened_by,opened_at)
          VALUES(?,?,?,?,?) RETURNING code`,source.handoverId,quantity,reason,actor,now)!.code;
      } else {
        const open=getOpenClaim(db,source,claim!,now);
        run(db,'INSERT INTO aftercare_decisions(claim_id,outcome,decided_by,decided_at) VALUES(?,?,?,?)',open.id,outcome,actor,now);
        receipt.code=claim!;
      }
      return savePickupCommand(db,actor,fingerprint,now,receipt);
    });
    return read?transaction.deferred():transaction.immediate();
  } finally { connection.close(); }
}
