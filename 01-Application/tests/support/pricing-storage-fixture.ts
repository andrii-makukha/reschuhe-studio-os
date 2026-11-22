import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { DataSettings } from '../../src/server/config/data-settings';
import { readAccessEnvironment } from '../../src/server/config/data-environment';
import { assertCompatibleApplicationSchema } from '../../src/server/database/application-migrations';
import { openDatabase } from '../../src/server/database/database-connection';
import { seedVersionThreeStaffAndCustomers, VERSION_TWO_TABLES } from './order-storage-fixture';

export const VERSION_THREE_TABLES = [...VERSION_TWO_TABLES, 'orders', 'assets', 'order_items', 'work_lots', 'active_asset_visits', 'order_number_counters', 'order_commands', 'order_events'] as const;
export function versionThreeSnapshot(sqlite: Database.Database, metadataVersion = true) {
 return Object.fromEntries(VERSION_THREE_TABLES.map(table => [table, sqlite.prepare(
  table === 'schema_migrations' ? 'SELECT * FROM schema_migrations WHERE version<=3'
   : table === 'application_metadata' && !metadataVersion ? 'SELECT singleton,dataset_id,environment,bootstrap_completed,created_at FROM application_metadata'
    : table === 'order_items' ? 'SELECT id,order_id,position,mode,unit,quantity,asset_id,identity_confirmed,category,description,brand,model,size,color,material,identifying_marks,condition_note,observations,due_date,version,created_at,updated_at FROM order_items'
    : `SELECT * FROM ${table}`,
 ).all().map(row => JSON.stringify(row)).sort()]));
}
/** Every one of the previous 26 tables is populated in an explicitly separate synthetic schema3. */
export async function seedVersionThreeStorage(settings: DataSettings) {
 const environment=readAccessEnvironment(settings);
 if(environment.environment!=='test')throw new Error('TEST_DATASET_REQUIRED');
 const previous=await seedVersionThreeStaffAndCustomers(settings),connection=openDatabase(settings),sqlite=connection.sqlite;
 try{
  if(assertCompatibleApplicationSchema(sqlite,environment)!==3)throw new Error('VERSION_THREE_REQUIRED');
  return sqlite.transaction(()=>{
   const now=Date.now(),assetId=randomUUID(),draftId=randomUUID(),individualOrderId=randomUUID(),groupOrderId=randomUUID();
   sqlite.prepare("INSERT INTO assets(id,account_id,kind,display_number,version,unit,category,description,brand,size,created_at,updated_at,created_by,updated_by) VALUES(?,?,'B2C','AS-000123',2,'pair','shoes','TEST original physical pair','TEST brand','TEST 42',?,?,?,?)").run(assetId,previous.customerId,now-500,now,previous.actorId,previous.actorId);
   function order(id:string,accountId:string,kind:'B2C'|'B2B',contactId:string|null=null,unitId:string|null=null){
    sqlite.prepare("INSERT INTO orders(id,account_id,kind,lifecycle,version,contact_id,unit_id,notes,created_at,updated_at,created_by,updated_by) VALUES(?,?,?,'Draft',1,?,?,'TEST intake notes',?,?,?,?)").run(id,accountId,kind,contactId,unitId,now-500,now,previous.actorId,previous.actorId);
    sqlite.prepare("INSERT INTO order_events(id,order_id,actor_id,event_type,entity_id,occurred_at,version,changed_fields_json) VALUES(?,?,?,'draft-created',?,?,1,'[\"accountId\"]')").run(randomUUID(),id,previous.actorId,id,now-500);
   }
   function item(orderId:string,mode:'new'|'group',quantity:number,asset:string|null,unit:'pair'|'piece'='pair'){
    const id=randomUUID();
    sqlite.prepare("INSERT INTO order_items(id,order_id,position,mode,unit,quantity,asset_id,identity_confirmed,category,description,condition_note,observations,due_date,version,created_at,updated_at) VALUES(?,?,1,?,?,?,?,0,'shoes','TEST preserved intake','TEST condition','TEST observations','2027-01-12',1,?,?)").run(id,orderId,mode,unit,quantity,asset,now-500,now);
    return id;
   }
   function register(id:string,accountId:string,kind:'B2C'|'B2B',number:string,itemId:string,quantity:number,asset:string|null){
    const lotId=randomUUID();
    sqlite.prepare("INSERT INTO work_lots(id,order_id,order_item_id,asset_id,mode,unit,quantity,lifecycle,created_at,created_by) VALUES(?,?,?,?,?,'pair',?,'Registered',?,?)").run(lotId,id,itemId,asset,asset?'individual':'group',quantity,now,previous.actorId);
    if(asset)sqlite.prepare('INSERT INTO active_asset_visits(asset_id,order_id,work_lot_id,started_at) VALUES(?,?,?,?)').run(asset,id,lotId,now);
    const account=sqlite.prepare<[string],{display_number:string}>('SELECT display_number FROM customer_accounts WHERE id=?').get(accountId)!;
    const customerSnapshot={id:accountId,kind,number:account.display_number,displayName:`TEST ${kind} preserved`,phone:null,email:null,address:null,version:4};
    const contact=kind==='B2B'?JSON.stringify({id:previous.contactId,displayName:'TEST selected contact',phone:null,email:null,roleLabel:null,version:2}):null;
    const unit=kind==='B2B'?JSON.stringify({id:previous.unitId,name:'TEST selected unit',parentId:null,version:3}):null;
    sqlite.prepare("UPDATE orders SET lifecycle='Registered',display_number=?,version=2,customer_snapshot_json=?,contact_snapshot_json=?,unit_snapshot_json=?,registered_at=?,registered_by=? WHERE id=?").run(number,JSON.stringify(customerSnapshot),contact,unit,now,previous.actorId,id);
    sqlite.prepare("INSERT INTO order_events(id,order_id,actor_id,event_type,entity_id,occurred_at,previous_version,version,changed_fields_json) VALUES(?,?,?,'registered',?,?,1,2,'[\"lifecycle\",\"number\"]')").run(randomUUID(),id,previous.actorId,id,now);
    return lotId;
   }
   order(draftId,previous.customerId,'B2C');const draftItemId=item(draftId,'group',3,null,'piece');
   order(individualOrderId,previous.customerId,'B2C');const individualItemId=item(individualOrderId,'new',1,assetId);
   const lotId=register(individualOrderId,previous.customerId,'B2C','RS-2026-C-0001',individualItemId,1,assetId);
   order(groupOrderId,previous.organizationId,'B2B',previous.contactId,previous.unitId);const groupItemId=item(groupOrderId,'group',30,null);
   register(groupOrderId,previous.organizationId,'B2B','RS-2026-B-0001',groupItemId,30,null);
   sqlite.prepare("UPDATE order_number_counters SET next_value=124 WHERE scope='asset'").run();
   for(const scope of ['order:2026:C','order:2026:B'])sqlite.prepare('INSERT INTO order_number_counters(scope,next_value) VALUES(?,2)').run(scope);
   for(const expires of [now-1,now+365*86_400_000])sqlite.prepare('INSERT INTO order_commands(actor_id,command_id,operation,payload_digest,result_json,completed_at,expires_at) VALUES(?,?,?,?,?,?,?)').run(previous.actorId,randomUUID(),'register-order','c'.repeat(64),JSON.stringify({orderId:individualOrderId,number:'RS-2026-C-0001',lifecycle:'Registered',version:2}),now-1000,expires);
   return{...previous,draftId,draftItemId,individualOrderId,individualItemId,groupOrderId,groupItemId,assetId,lotId};
  }).immediate();
 }finally{connection.close();}
}
