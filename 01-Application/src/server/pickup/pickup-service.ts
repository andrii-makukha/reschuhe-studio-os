import 'server-only';
import {sealIssuedOrder} from '../costing/order-cost';
import { createHash } from 'node:crypto';
import type { DataSettings } from '../config/data-settings';
import { createStaffAccess } from '../staff-access/staff-access-service';
import { openAccessDatabase, openReadonlyAccessDatabase } from '../database/access-database';
import { many, one, run, type Sqlite } from '../customer-workspace/customer-repository';
import { searchKey } from '../customer-workspace/customer-validation';
import { agreedServices } from '../processing/accepted-scope';
import { fail, keys, uuid, type Input } from '../processing/lot-request';
import { priorPickupCommand, savePickupCommand } from './pickup-command';
import { validShelfChoice, zoneOf } from '@/pickup/reception-shelves';
import { resolveShelf, shelfDirectory } from './reception-shelves';
import { validTag, type PickupAction, type PickupLot, type PickupOrder, type PickupReceipt, type Shelf } from '@/pickup/pickup-contract';

const string = (value:unknown,max:number) => {
  if(typeof value!=='string'||value.length>max||/[\p{Cc}\p{Cs}]/u.test(value)) return fail('INVALID_INPUT');
  return value.trim();
};
function version(value:unknown) {
  return typeof value==='number'&&Number.isSafeInteger(value)&&value>=0 ? value : fail('INVALID_INPUT');
}
interface Tag {id:number;code:string;root:string;part:number;orderId:string}
export function findTag(db:Sqlite,input:unknown):Tag {
  const code=string(input,32).toUpperCase();
  if(!validTag(code)) return fail('INVALID_TAG');
  return one<Tag>(db,`SELECT t.id,t.code,t.root_id root,t.part,w.order_id orderId FROM pickup_tags t
    JOIN work_lots w ON w.id=t.root_id WHERE t.code=?`,code)??fail('NOT_AVAILABLE');
}

type LotRow=Omit<PickupLot,'shelf'|'issued'|'ready'> & {
  ready:number; shelfCode:string|null; shelfName:string|null; issueCode:string|null; at:number; recipient:string; employee:string
};
export function readPickupLots(db:Sqlite,orderId:string):PickupLot[] {
  const rows=many<LotRow>(db,`SELECT t.code tag,i.position,t.part,a.display_number asset,w.unit,i.category,
    CASE t.part WHEN 1 THEN split.first_qty WHEN 2 THEN split.second_qty ELSE w.quantity END quantity,
    IFNULL(q.kind='qc-pass',0) ready,coalesce(q.version,0) qualityVersion,coalesce(p.version,0) placementVersion,
    s.code shelfCode,s.name shelfName,h.code issueCode,h.occurred_at at,h.recipient,staff.display_name employee
    FROM work_lots w JOIN order_items i ON i.id=w.order_item_id JOIN pickup_tags t ON t.root_id=w.id
    LEFT JOIN assets a ON a.id=w.asset_id LEFT JOIN processing_events split ON split.root_id=w.id AND split.kind='split'
    LEFT JOIN quality_events q ON q.root_id=w.id AND q.part=t.part AND q.version=(SELECT max(version) FROM quality_events WHERE root_id=w.id AND part=t.part)
    LEFT JOIN pickup_placements p ON p.tag_id=t.id AND p.version=(SELECT max(version) FROM pickup_placements WHERE tag_id=t.id)
    LEFT JOIN pickup_locations s ON s.id=p.location_id LEFT JOIN pickup_handovers h ON h.tag_id=t.id
    LEFT JOIN employee_accounts staff ON staff.id=h.actor_id
    WHERE w.order_id=? AND w.lifecycle='Registered' AND (split.root_id IS NULL)=(t.part=0) ORDER BY i.position,t.part`,orderId);
  const expected=one<{total:number}>(db,'SELECT sum(quantity) total FROM order_items WHERE order_id=?',orderId)?.total;
  if(!rows.length||rows.reduce((sum,row)=>sum+row.quantity,0)!==expected) throw Error('STORAGE_UNAVAILABLE');
  const origins=many<{tag:string;orderId:string;number:string;sourceTag:string;handover:string;claim:string|null}>(db,`
    SELECT dest.code tag,o.id orderId,o.display_number number,src.code sourceTag,h.code handover,c.code claim
    FROM work_lots w JOIN pickup_tags dest ON dest.root_id=w.id JOIN return_visits v ON v.new_tag_id=dest.id
    JOIN pickup_handovers h ON h.id=v.handover_id JOIN pickup_tags src ON src.id=h.tag_id
    JOIN work_lots old ON old.id=src.root_id JOIN orders o ON o.id=old.order_id
    LEFT JOIN aftercare_claims c ON c.id=v.claim_id WHERE w.order_id=?`,orderId);
  const originsByTag=new Map(origins.map(({tag,sourceTag,...origin})=>[tag,{...origin,tag:sourceTag}]));
  return rows.map(({ready,shelfCode,shelfName,issueCode,at,recipient,employee,...lot})=>({
    ...lot,...(originsByTag.has(lot.tag)?{origin:originsByTag.get(lot.tag)}:{}),ready:!!ready,shelf:shelfCode?{code:shelfCode,name:shelfName}:null,issued:issueCode?{code:issueCode,at,recipient,employee}:null,
  }));
}

export function pickupAction(settings:DataSettings,runtimeInstanceId:string,token:string,input:Input,action:PickupAction,clock?:number){
  const reading=action==='pickup-order'||action==='pickup-scan'||action==='pickup-locate'||action==='pickup-locations';
  const connection=reading?openReadonlyAccessDatabase(settings):openAccessDatabase(settings);
  try {
    const db=connection.sqlite;
    const tx=db.transaction(()=>{
      const now=clock??Date.now();
      const auth=createStaffAccess(settings,{runtimeInstanceId,now:()=>now});
      const permission=action==='pickup-issue'?'pickup:issue':action==='pickup-place'?'pickup:place':action==='pickup-new-location'?'pickup:manage-locations':'pickup:read';
      const authorize=(p:Parameters<typeof auth.authorizeInTransaction>[3])=>auth.authorizeInTransaction(db,connection.environment.datasetId,token,p);
      const actor=authorize(permission).employeeId;
      if(action==='pickup-locations'){
        keys(input,['action','query']);
        const query=searchKey(string(input.query??'',80));
        db.function('pickup_search_key',{deterministic:true},value=>typeof value==='string'?searchKey(value):'');
        const stored=many<Shelf>(db,`SELECT code,name FROM pickup_locations WHERE ?='' OR instr(lower(code),?)>0
          OR instr(pickup_search_key(name),?)>0 ORDER BY id LIMIT 50`,query,query,query);
        return shelfDirectory(stored,query);
      }
      const fields:Record<Exclude<PickupAction,'pickup-locations'>,string[]>={
        'pickup-order':['orderId'],'pickup-scan':['tag','orderId'],'pickup-locate':['tag'],'pickup-new-location':['commandId','name'],
        'pickup-place':['commandId','orderId','tag','shelf','expectedVersion'],
        'pickup-issue':['commandId','orderId','tag','expectedVersion','qualityVersion','recipient','verified'],
      };
      keys(input,['action',...fields[action]]);
      const tag=action==='pickup-order'||action==='pickup-new-location'?null:findTag(db,input.tag);
      let order:{id:string;number:string;kind:'B2C'|'B2B';lifecycle:string}|undefined;
      if(action!=='pickup-new-location'){
        const id=(action==='pickup-scan'||action==='pickup-locate')&&input.orderId===undefined?tag?.orderId:input.orderId;
        if(typeof id!=='string'||!uuid.test(id)) return fail('INVALID_INPUT');
        order=one(db,`SELECT id,display_number number,kind,lifecycle FROM orders WHERE id=? AND lifecycle IN ('Registered','Accepted')`,id);
        if(!order) return fail('NOT_AVAILABLE');
        authorize('orders:read');
        authorize(order.kind==='B2B'?'organizations:read':'customers:read');
        if(tag&&tag.orderId!==id) return fail('WRONG_ORDER');
      }
      if(action==='pickup-locate') return {orderId:order!.id,number:order!.number};
      if(action==='pickup-order'||action==='pickup-scan'){
        const lots=readPickupLots(db,order!.id);
        const replacements=tag&&!lots.some(l=>l.tag===tag.code)
          ?many<{code:string}>(db,'SELECT code FROM pickup_tags WHERE root_id=? AND part>0 ORDER BY part',tag.root).map(t=>t.code):[];
        return {orderId:order!.id,number:order!.number,lots,replacements} satisfies PickupOrder;
      }
      const commandId=input.commandId;
      if(typeof commandId!=='string'||!uuid.test(commandId))return fail('INVALID_INPUT');
      const name=action==='pickup-new-location'?string(input.name,80):null;
      const shelf=action==='pickup-place'?string(input.shelf,32).toUpperCase():null;
      if(shelf!==null&&!validShelfChoice(shelf))return fail('INVALID_SHELF');
      const seen=tag?version(input.expectedVersion):null;
      const quality=action==='pickup-issue'?version(input.qualityVersion):null;
      const recipient=action==='pickup-issue'?string(input.recipient,120):null;
      if(action==='pickup-issue'&&(!recipient||input.verified!==true))return fail('INVALID_INPUT');
      const fingerprint=createHash('sha256').update(JSON.stringify([action,order?.id,tag?.code,name,shelf,seen,quality,recipient])).digest('hex');
      const prior=priorPickupCommand(db,actor,commandId,fingerprint,now);
      if(prior) return prior;
      let code:string;
      if(action==='pickup-new-location'){
        if(name && zoneOf(name.toUpperCase()))return fail('CONFLICT');
        if(name&&one(db,'SELECT 1 FROM pickup_locations WHERE name=? COLLATE NOCASE',name))return fail('CONFLICT');
        code=one<{code:string}>(db,'INSERT INTO pickup_locations(name,actor_id,created_at) VALUES(?,?,?) RETURNING code',name||null,actor,now)!.code;
      }else{
        const lot=readPickupLots(db,order!.id).find(l=>l.tag===tag!.code);
        if(!lot)return fail('RETIRED_TAG');
        if(lot.issued)return fail('ALREADY_ISSUED');
        if(seen!==lot.placementVersion)return fail('CONFLICT');
        const last=one<{at:number}>(db,'SELECT occurred_at at FROM pickup_placements WHERE tag_id=? AND version=?',tag!.id,seen!);
        if(last&&now<last.at)return fail('CLOCK_CONFLICT');
        if(action==='pickup-place'){
          const location=resolveShelf(db,shelf!,actor,now);
          if(!location)return fail('INVALID_SHELF');
          if(lot.shelf?.code===location.code)return fail('CONFLICT');
          run(db,"INSERT INTO pickup_placements(tag_id,version,location_id,actor_id,occurred_at,source) VALUES(?,?,?,?,?,'place')",tag!.id,seen!+1,location.id,actor,now);
          code=shelf!;
        }else{
          if(order!.lifecycle!=='Accepted'||!lot.ready)return fail('NOT_READY');
          if(quality!==lot.qualityVersion)return fail('CONFLICT');
          agreedServices(db,order!.id);
          const decision=one<{at:number}>(db,'SELECT occurred_at at FROM quality_events WHERE root_id=? AND part=? AND version=?',tag!.root,tag!.part,quality);
          if(!decision||now<decision.at)return fail('CLOCK_CONFLICT');
          code=one<{code:string}>(db,`INSERT INTO pickup_handovers(tag_id,quality_version,placement_version,quantity,recipient,actor_id,occurred_at)
            VALUES(?,?,?,?,?,?,?) RETURNING code`,tag!.id,quality,seen||null,lot.quantity,recipient,actor,now)!.code;
          sealIssuedOrder(db,order!.id);
        }
      }
      const result:PickupReceipt={action,commandId,code,tag:tag?.code??null,orderId:order?.id??null};
      return savePickupCommand(db,actor,fingerprint,now,result);
    });
    return reading?tx.deferred():tx.immediate();
  } finally {connection.close();}
}
