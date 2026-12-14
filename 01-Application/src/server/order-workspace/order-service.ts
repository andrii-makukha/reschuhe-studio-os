import 'server-only';
import { resolveShelf } from '../pickup/reception-shelves';
import { zoneOf } from '@/pickup/reception-shelves';
import { orderProcessingSummary } from '../processing/accepted-scope';
import { createHash, randomUUID } from 'node:crypto';
import { validIntakeShelves, ORDER_COMMAND_REPLAY_MS, ORDER_MAX_OFFSET, type AddOrderItemInput, type AssetHistoryInput, type AssetVisit, type CreateDraftInput, type DraftCommandInput, type GetAssetInput, type GetOrderInput, type OrderContactSnapshot, type OrderErrorCode, type OrderMutationResult, type OrderOperation, type OrderPage, type OrderReview, type OrderUnitSnapshot, type RegisterOrderInput, type RemoveOrderItemInput, type SearchAssetsInput, type SearchOrdersInput, type UpdateDraftInput, type UpdateOrderItemInput } from '@/order-workspace/order-contract';
import type { AccessPermission, OrderPermission } from '@/staff-access/access-contract';
import type { CustomerKind } from '@/customer-workspace/customer-contract';
import type { DataSettings } from '../config/data-settings';
import { openAccessDatabase, openReadonlyAccessDatabase } from '../database/access-database';
import { createStaffAccess } from '../staff-access/staff-access-service';
import { accountRow, unitView, type ContactRow, type UnitRow } from '../customer-workspace/customer-repository';
import * as v from './order-validation';
import { OrderError } from './order-error';
import * as r from './order-repository';

export interface OrderWorkspaceOptions { readonly runtimeInstanceId:string; readonly now?:()=>number }
type Receipt=Omit<OrderMutationResult,'commandId'|'operation'|'replayed'>;
interface CommandRow { operation:string;payload_digest:string;result_json:string;completed_at:number;expires_at:number }
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const customerPermission=(kind:CustomerKind):AccessPermission=>kind==='B2C'?'customers:read':'organizations:read';
function page<T>(rows:readonly T[],pagination:{limit:number;offset:number}):OrderPage<T> {const more=rows.length>pagination.limit,nextAllowed=pagination.offset+pagination.limit<=ORDER_MAX_OFFSET;return {items:rows.slice(0,pagination.limit),...pagination,hasMore:more&&nextAllowed,limitReached:more&&!nextAllowed};}
function mapped(error:unknown):OrderError {
 if(error instanceof OrderError)return error;
 const allowed:readonly OrderErrorCode[]=['INVALID_INPUT','UNAUTHENTICATED','FORBIDDEN','PASSWORD_CHANGE_REQUIRED','SETUP_REQUIRED','STORAGE_UNAVAILABLE','SCHEMA_INCOMPATIBLE','NOT_FOUND','INVALID_RELATION','ARCHIVED','LIMIT_REACHED','COMMAND_EXPIRED','CONFLICT'];
 if(error&&typeof error==='object'&&'code'in error&&typeof error.code==='string'&&allowed.includes(error.code as OrderErrorCode))return new OrderError(error.code as OrderErrorCode);
 return new OrderError('STORAGE_UNAVAILABLE');
}
/** Short local transactions contain authorization, composition checks, numbers, snapshots and receipts. */
export function createOrderWorkspace(settings:DataSettings,options:OrderWorkspaceOptions,
  transaction?:{sqlite:r.Sqlite;environment:{datasetId:string}}) {
 const auth=createStaffAccess(settings,options),clock=options.now??Date.now;
 const now=()=>{const time=clock();return Number.isSafeInteger(time)&&time>=0&&time<=8_640_000_000_000_000?time:v.fail('STORAGE_UNAVAILABLE');};
 function safe<T>(action:()=>T):T {try{return action();}catch(error){throw mapped(error);}}
 function database<T>(readonly:boolean,action:(db:r.Sqlite,datasetId:string)=>T):T {
  if(transaction){
   // Repeat intake composes the normal order commands as savepoints of one physical handoff.
   if(!transaction.sqlite.inTransaction) v.fail('STORAGE_UNAVAILABLE');
   return action(transaction.sqlite,transaction.environment.datasetId);
  }
  const connection=readonly?openReadonlyAccessDatabase(settings):openAccessDatabase(settings);try{return action(connection.sqlite,connection.environment.datasetId);}finally{connection.close();}}
 function authorize(db:r.Sqlite,datasetId:string,token:string,permission:AccessPermission) {return auth.authorizeInTransaction(db,datasetId,token,permission);}
 function read<T>(token:string,permission:OrderPermission,action:(db:r.Sqlite,scope:(kind:CustomerKind)=>void)=>T):T {return safe(()=>database(true,(db,datasetId)=>db.transaction(()=>{authorize(db,datasetId,token,permission);if(permission==='orders:register')authorize(db,datasetId,token,'assets:select');return action(db,kind=>{authorize(db,datasetId,token,customerPermission(kind));});}).deferred()));}
 function expected(row:{version:number},version:number) {if(row.version!==version)v.fail('CONFLICT');}
 function draft(row:r.OrderRow) {if(row.lifecycle!=='Draft')v.fail('IMMUTABLE_ORDER');}
 function active(row:{status:string}) {if(row.status!=='active')v.fail('ARCHIVED');}
 function bump(db:r.Sqlite,row:r.OrderRow,actor:string,time:number) {if(row.version>=Number.MAX_SAFE_INTEGER)v.fail('LIMIT_REACHED');if(r.run(db,'UPDATE orders SET version=version+1,updated_at=?,updated_by=? WHERE id=? AND version=?',time,actor,row.id,row.version).changes!==1)v.fail('CONFLICT');}
 function result(row:r.OrderRow,itemId:string|null=null,alreadyRegistered=false):Receipt {return {orderId:row.id,number:row.display_number,lifecycle:row.lifecycle,version:row.version,itemId,alreadyRegistered};}
 function mutation(token:string,permission:OrderPermission,operation:OrderOperation,commandId:string,payload:unknown,perform:(db:r.Sqlite,actor:string,time:number,scope:(kind:CustomerKind)=>void)=>Receipt):OrderMutationResult {
  return safe(()=>database(false,(db,datasetId)=>db.transaction(()=>{
   const actor=authorize(db,datasetId,token,permission),hash=digest({operation,payload});
   if(operation==='add-item'||operation==='update-item'||operation==='register-order')authorize(db,datasetId,token,'assets:select');
   if (operation === 'register-order' && payload && typeof payload === 'object' && 'intakeShelves' in payload) authorize(db,datasetId,token,'pickup:place');
   const scope=(kind:CustomerKind)=>{authorize(db,datasetId,token,customerPermission(kind));};
   const previous=r.one<CommandRow>(db,'SELECT * FROM order_commands WHERE actor_id=? AND command_id=?',actor.employeeId,commandId);
   const time=now();
   if(previous) {
    if(previous.operation!==operation||previous.payload_digest!==hash)v.fail('CONFLICT');
    if(time<previous.completed_at||time>=previous.expires_at)v.fail('COMMAND_EXPIRED');
    const stored=JSON.parse(previous.result_json) as OrderMutationResult;
    v.keys(stored,['commandId','operation','orderId','number','lifecycle','version','itemId','replayed','alreadyRegistered']);
    if(stored.commandId!==commandId||stored.operation!==operation||!Number.isSafeInteger(stored.version)||stored.version<1||typeof stored.alreadyRegistered!=='boolean'||(stored.itemId!==null&&v.id(stored.itemId)!==stored.itemId))v.fail('STORAGE_UNAVAILABLE');
    const row=r.orderRow(db,v.id(stored.orderId));scope(row.kind);
    if(stored.version>row.version||!['Draft','Registered','HandedOver'].includes(stored.lifecycle)||(stored.number!==null&&stored.number!==row.display_number))v.fail('STORAGE_UNAVAILABLE');
    return {commandId,operation,orderId:row.id,number:stored.number,lifecycle:stored.lifecycle,version:stored.version,itemId:stored.itemId,replayed:true,alreadyRegistered:stored.alreadyRegistered};
   }
   const receipt=perform(db,actor.employeeId,time,scope),completed:OrderMutationResult={commandId,operation,...receipt,replayed:false};
   r.run(db,'INSERT INTO order_commands(actor_id,command_id,operation,payload_digest,result_json,completed_at,expires_at) VALUES(?,?,?,?,?,?,?)',actor.employeeId,commandId,operation,hash,JSON.stringify(completed),time,time+ORDER_COMMAND_REPLAY_MS);
   return completed;
  }).immediate()));
 }
 function event(db:r.Sqlite,orderId:string,actor:string,time:number,eventType:string,entityId:string,previousVersion:number|null,version:number,fields:readonly string[]) {r.run(db,'INSERT INTO order_events(id,order_id,actor_id,event_type,entity_id,occurred_at,previous_version,version,changed_fields_json) VALUES(?,?,?,?,?,?,?,?,?)',randomUUID(),orderId,actor,eventType,entityId,time,previousVersion,version,JSON.stringify(fields));}
 function relations(db:r.Sqlite,row:Pick<r.OrderRow,'account_id'|'kind'|'contact_id'|'unit_id'>,requireActive:boolean) {
  const account=accountRow(db,row.account_id,row.kind);if(requireActive)active(account);
  if(row.kind==='B2C'&&(row.contact_id!==null||row.unit_id!==null))v.fail('INVALID_RELATION');
  let contact:OrderContactSnapshot|null=null,unit:OrderUnitSnapshot|null=null;
  if(row.contact_id) {const child=r.one<ContactRow>(db,'SELECT * FROM organization_contacts WHERE organization_id=? AND id=?',row.account_id,row.contact_id)??v.fail('INVALID_RELATION');if(requireActive)active(child);contact={id:child.id,displayName:child.display_name,roleLabel:child.role_label,phone:child.phone_raw,email:child.email_raw,version:child.version};}
  if(row.unit_id) {const child=r.one<UnitRow>(db,'SELECT * FROM organization_units WHERE organization_id=? AND id=?',row.account_id,row.unit_id)??v.fail('INVALID_RELATION');if(requireActive&&!unitView(db,child,account).effectiveActive)v.fail('ARCHIVED');unit={id:child.id,name:child.name,parentId:child.parent_id,version:child.version};}
  return {account,customerSnapshot:r.customerSnapshot(account),contactSnapshot:contact,unitSnapshot:unit};
 }
 function itemRelations(db:r.Sqlite,row:r.OrderRow,item:ReturnType<typeof v.item>,excludeId:string|null) {
  if(item.mode!=='existing')return;
  const asset=r.assetRow(db,row.account_id,row.kind,item.assetId!);if(asset.unit!==item.unit)v.fail('INVALID_RELATION');
  if(r.one(db,'SELECT id FROM order_items WHERE order_id=? AND asset_id=? AND (? IS NULL OR id<>?)',row.id,asset.id,excludeId,excludeId))v.fail('DUPLICATE_ASSET');
 }
 function review(db:r.Sqlite,row:r.OrderRow):OrderReview {
  draft(row);const current=relations(db,row,true),composition=r.items(db,row.id);if(!composition.length)v.fail('EMPTY_ORDER');
  const assets:{id:string;version:number}[]=[],seen=new Set<string>();
  for(const item of composition) {
   const checked=v.item({mode:item.mode,unit:item.unit,quantity:item.quantity,assetId:item.mode==='existing'?item.asset_id:null,identityConfirmed:item.identity_confirmed===1,category:item.category,description:item.description,brand:item.brand,model:item.model,size:item.size,color:item.color,material:item.material,identifyingMarks:item.identifying_marks,conditionNote:item.condition_note,observations:item.observations,dueDate:item.due_date});
   if(checked.mode==='existing') {const asset=r.assetRow(db,row.account_id,row.kind,checked.assetId!);if(asset.unit!==item.unit)v.fail('INVALID_RELATION');if(seen.has(asset.id))v.fail('DUPLICATE_ASSET');seen.add(asset.id);if(r.one(db,'SELECT asset_id FROM active_asset_visits WHERE asset_id=?',asset.id))v.fail('ASSET_ACTIVE');assets.push({id:asset.id,version:asset.version});}
  }
  const versions={order:row.version,customer:current.account.version,contact:current.contactSnapshot?.version??null,unit:current.unitSnapshot?.version??null,assets:assets.sort((a,b)=>a.id.localeCompare(b.id))};
  const snapshots={customerSnapshot:current.customerSnapshot,contactSnapshot:current.contactSnapshot,unitSnapshot:current.unitSnapshot};
  const reviewDigest=digest({orderId:row.id,versions,...snapshots,contactId:row.contact_id,unitId:row.unit_id,notes:row.notes,items:composition.map(r.itemView)});
  return {order:r.orderDetail(db,row),reviewDigest,versions,...snapshots};
 }
 function sequence(db:r.Sqlite,scope:string):number {
  r.run(db,'INSERT INTO order_number_counters(scope,next_value) VALUES(?,1) ON CONFLICT(scope) DO NOTHING',scope);
  const value=r.one<{next_value:number}>(db,'SELECT next_value FROM order_number_counters WHERE scope=?',scope)?.next_value;
  if(value===undefined||!Number.isSafeInteger(value)||value<1||value>=Number.MAX_SAFE_INTEGER)v.fail('LIMIT_REACHED');
  r.run(db,'UPDATE order_number_counters SET next_value=next_value+1 WHERE scope=? AND next_value=?',scope,value);return value;
 }
 function searchOrders(token:string,input:SearchOrdersInput={}) {
  v.keys(input,['query','accountId','kind','lifecycle','limit','offset']);const query=v.text(input.query,160)?.toLowerCase()??'',accountId=v.optionalId(input.accountId),kind=input.kind===undefined?null:v.kind(input.kind),lifecycle=v.lifecycle(input.lifecycle),pagination=v.page(input);
  return read(token,'orders:read',(db,scope)=>{if(kind)scope(kind);else{scope('B2C');scope('B2B');}if(accountId){const account=r.one<{kind:CustomerKind}>(db,'SELECT kind FROM customer_accounts WHERE id=?',accountId)??v.fail('NOT_FOUND');scope(account.kind);if(kind&&account.kind!==kind)v.fail('NOT_FOUND');}
   const rows=r.many<r.OrderRow>(db,`SELECT o.* FROM orders o JOIN customer_accounts c ON c.id=o.account_id WHERE (? IS NULL OR o.account_id=?) AND (? IS NULL OR o.kind=?) AND (?='all' OR ?='CancelledIntake' OR o.lifecycle=?) AND (CASE WHEN ?='CancelledIntake' THEN ${r.cancelledIntakeSql} ELSE NOT ${r.cancelledIntakeSql} END) AND (?='' OR instr(lower(COALESCE(o.display_number,'')),?)>0 OR instr(lower(c.display_number),?)>0 OR EXISTS(SELECT 1 FROM order_items i JOIN assets a ON a.id=i.asset_id WHERE i.order_id=o.id AND instr(lower(a.display_number),?)>0)) ORDER BY o.created_at DESC,o.id DESC LIMIT ? OFFSET ?`,accountId,accountId,kind,kind,lifecycle,lifecycle,lifecycle,lifecycle,query,query,query,query,pagination.limit+1,pagination.offset);
   return page(rows.map(row=>r.orderSummary(db,row)),pagination);
  });
 }
 function getOrder(token:string,input:GetOrderInput) {v.keys(input,['id']);const id=v.id(input.id);return read(token,'orders:read',(db,scope)=>{const row=r.orderRow(db,id);scope(row.kind);return {...r.orderDetail(db,row), processing:row.lifecycle==='Accepted' ? orderProcessingSummary(db,row.id) : null};});}
 function createDraft(token:string,input:CreateDraftInput) {
  v.keys(input,['commandId','accountId','kind','contactId','unitId','notes']);const commandId=v.id(input.commandId),accountId=v.id(input.accountId),kind=v.kind(input.kind),fields=v.metadata(input);
  return mutation(token,'orders:create','create-draft',commandId,{accountId,kind,...fields},(db,actor,time,scope)=>{scope(kind);const account=accountRow(db,accountId,kind);active(account);relations(db,{account_id:accountId,kind,contact_id:fields.contactId,unit_id:fields.unitId},true);const id=randomUUID();
   r.run(db,"INSERT INTO orders(id,account_id,kind,lifecycle,display_number,version,contact_id,unit_id,notes,customer_snapshot_json,contact_snapshot_json,unit_snapshot_json,created_at,updated_at,registered_at,created_by,updated_by,registered_by) VALUES(?,?,?,'Draft',NULL,1,?,?,?,NULL,NULL,NULL,?,?,NULL,?,?,NULL)",id,accountId,kind,fields.contactId,fields.unitId,fields.notes,time,time,actor,actor);
   const row=r.orderRow(db,id);relations(db,row,true);event(db,id,actor,time,'draft-created',id,null,1,['accountId','contactId','unitId','notes']);return result(row);
  });
 }
 function draftInput(input:DraftCommandInput) {return {id:v.id(input.id),expectedVersion:v.version(input.expectedVersion),commandId:v.id(input.commandId)};}
 function updateDraft(token:string,input:UpdateDraftInput) {
  v.keys(input,['id','expectedVersion','commandId','contactId','unitId','notes']);const command=draftInput(input),patch=v.metadataPatch(input);
  return mutation(token,'orders:update','update-draft',command.commandId,{...command,patch},(db,actor,time,scope)=>{const row=r.orderRow(db,command.id);scope(row.kind);draft(row);expected(row,command.expectedVersion);const fields={contactId:row.contact_id,unitId:row.unit_id,notes:row.notes,...patch};relations(db,{...row,contact_id:fields.contactId,unit_id:fields.unitId},true);
   r.run(db,'UPDATE orders SET contact_id=?,unit_id=?,notes=? WHERE id=?',fields.contactId,fields.unitId,fields.notes,row.id);bump(db,row,actor,time);event(db,row.id,actor,time,'draft-updated',row.id,row.version,row.version+1,Object.keys(patch));return result(r.orderRow(db,row.id));
  });
 }
 function saveItem(token:string,input:AddOrderItemInput|UpdateOrderItemInput,update:boolean) {
  v.keys(input,['id','expectedVersion','commandId',...(update?['itemId']:[]),...v.itemKeys]);const command=draftInput(input),itemId=update?v.id((input as UpdateOrderItemInput).itemId):null,fields=v.item(input);
  return mutation(token,'orders:update',update?'update-item':'add-item',command.commandId,{...command,itemId,fields},(db,actor,time,scope)=>{const row=r.orderRow(db,command.id);scope(row.kind);draft(row);expected(row,command.expectedVersion);relations(db,row,true);
   itemRelations(db,row,fields,itemId);const id=itemId??randomUUID();
   if(update) {const existing=r.one<r.ItemRow>(db,'SELECT * FROM order_items WHERE id=? AND order_id=?',id,row.id)??v.fail('NOT_FOUND');if(existing.version>=Number.MAX_SAFE_INTEGER)v.fail('LIMIT_REACHED');
    r.run(db,'UPDATE order_items SET mode=?,unit=?,quantity=?,asset_id=?,identity_confirmed=?,category=?,description=?,brand=?,model=?,size=?,color=?,material=?,identifying_marks=?,defect_zone=CASE WHEN ? THEN ? ELSE defect_zone END,defect_side=CASE WHEN ? THEN ? ELSE defect_side END,condition_note=?,observations=?,due_date=?,version=version+1,updated_at=? WHERE id=? AND order_id=?',fields.mode,fields.unit,fields.quantity,fields.assetId,Number(fields.identityConfirmed),fields.category,fields.description,fields.brand,fields.model,fields.size,fields.color,fields.material,fields.identifyingMarks,Number(fields.defectZone!==undefined),fields.defectZone??null,Number(fields.defectSide!==undefined),fields.defectSide??null,fields.conditionNote,fields.observations,fields.dueDate,time,id,row.id);
   } else {const composition=r.items(db,row.id);v.assertItemCount(composition.length);const position=(composition.at(-1)?.position??0)+1;
    r.run(db,'INSERT INTO order_items(id,order_id,position,mode,unit,quantity,asset_id,identity_confirmed,category,description,brand,model,size,color,material,identifying_marks,defect_zone,defect_side,condition_note,observations,due_date,version,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,1,?,?)',id,row.id,position,fields.mode,fields.unit,fields.quantity,fields.assetId,Number(fields.identityConfirmed),fields.category,fields.description,fields.brand,fields.model,fields.size,fields.color,fields.material,fields.identifyingMarks,fields.defectZone??null,fields.defectSide??null,fields.conditionNote,fields.observations,fields.dueDate,time,time);
   }
   if (fields.defects!==undefined) {
    if (update) r.run(db,'DELETE FROM visit_defects WHERE order_item_id=?',id);
    const insert=db.prepare('INSERT INTO visit_defects(order_item_id,position,kind,zone,side) VALUES(?,?,?,?,?)');
    fields.defects.forEach(({kind,zone,side},index)=>insert.run(id,index+1,kind,zone,side));
   }
   bump(db,row,actor,time);event(db,row.id,actor,time,update?'item-updated':'item-added',id,row.version,row.version+1,v.itemKeys);return result(r.orderRow(db,row.id),id);
  });
 }
 function removeItem(token:string,input:RemoveOrderItemInput) {v.keys(input,['id','expectedVersion','commandId','itemId']);const command=draftInput(input),itemId=v.id(input.itemId);return mutation(token,'orders:update','remove-item',command.commandId,{...command,itemId},(db,actor,time,scope)=>{const row=r.orderRow(db,command.id);scope(row.kind);draft(row);expected(row,command.expectedVersion);relations(db,row,true);if(r.run(db,'DELETE FROM order_items WHERE id=? AND order_id=?',itemId,row.id).changes!==1)v.fail('NOT_FOUND');r.items(db,row.id).forEach((item,index)=>{if(item.position!==index+1)r.run(db,'UPDATE order_items SET position=?,version=version+1,updated_at=? WHERE id=? AND order_id=?',index+1,time,item.id,row.id);});bump(db,row,actor,time);event(db,row.id,actor,time,'item-removed',itemId,row.version,row.version+1,[]);return result(r.orderRow(db,row.id),itemId);});}
 function reviewOrder(token:string,input:GetOrderInput) {v.keys(input,['id']);const id=v.id(input.id);return read(token,'orders:register',(db,scope)=>{const row=r.orderRow(db,id);scope(row.kind);return review(db,row);});}
 function registerOrder(token:string,input:RegisterOrderInput) {
  v.keys(input,['id','expectedVersion','commandId','reviewDigest','expectedCustomerVersion','intakeShelves']);
  if (input.intakeShelves !== undefined && !validIntakeShelves(input.intakeShelves)) v.fail('INVALID_INPUT');
  const shelves = input.intakeShelves;
  const command=draftInput(input),reviewDigest=v.digest(input.reviewDigest),expectedCustomerVersion=v.version(input.expectedCustomerVersion);
  return mutation(token,'orders:register','register-order',command.commandId,{...command,reviewDigest,expectedCustomerVersion,...(shelves ? {intakeShelves:Object.fromEntries(Object.entries(shelves).sort(([a],[b])=>a.localeCompare(b)))} : {})},(db,actor,time,scope)=>{const row=r.orderRow(db,command.id);scope(row.kind);
   if(row.lifecycle!=='Draft') {
    if (shelves) {
     const placements = r.many<{itemId:string;code:string;name:string|null}>(db,`SELECT w.order_item_id itemId,s.code,s.name FROM work_lots w
       JOIN pickup_tags t ON t.root_id=w.id AND t.part=0 JOIN pickup_placements p ON p.tag_id=t.id AND p.version=1
       JOIN pickup_locations s ON s.id=p.location_id WHERE w.order_id=?`,row.id);
     if (placements.length!==Object.keys(shelves).length || placements.some(p=>shelves[p.itemId]!==p.code && !(zoneOf(p.name) && shelves[p.itemId]===p.name))) v.fail('CONFLICT');
    }
    return result(row,null,true);
   }expected(row,command.expectedVersion);const checked=review(db,row);if(expectedCustomerVersion!==checked.versions.customer||reviewDigest!==checked.reviewDigest)v.fail('REVIEW_REQUIRED');
   const year=Number(new Intl.DateTimeFormat('en',{timeZone:'Europe/Berlin',year:'numeric'}).format(time));if(year<1900||year>9999)v.fail('LIMIT_REACHED');const segment=row.kind==='B2C'?'C':'B',number=`RS-${year}-${segment}-${String(sequence(db,`order:${year}:${segment}`)).padStart(4,'0')}`;
   const items = r.items(db,row.id);
   if (!shelves) v.fail('INVALID_INPUT');
   if (shelves && (Object.keys(shelves).length !== items.length || items.some(item => !shelves[item.id] || !item.condition_note?.trim()))) v.fail('INVALID_INPUT');
   for(const item of items) {
    let assetId=item.asset_id;
    if(item.mode==='new') {assetId=randomUUID();const assetNumber=`AS-${String(sequence(db,'asset')).padStart(6,'0')}`;
     r.run(db,'INSERT INTO assets(id,account_id,kind,display_number,version,unit,category,description,brand,model,size,color,material,identifying_marks,created_at,updated_at,created_by,updated_by) VALUES(?,?,?,?,1,?,?,?,?,?,?,?,?,?,?,?,?,?)',assetId,row.account_id,row.kind,assetNumber,item.unit,item.category,item.description,item.brand,item.model,item.size,item.color,item.material,item.identifying_marks,time,time,actor,actor);
     r.run(db,'UPDATE order_items SET asset_id=? WHERE id=? AND order_id=?',assetId,item.id,row.id);
    }
    const lotId=randomUUID();r.run(db,'INSERT INTO work_lots(id,order_id,order_item_id,asset_id,mode,unit,quantity,lifecycle,created_at,created_by) VALUES(?,?,?,?,?,?,?,\'Registered\',?,?)',lotId,row.id,item.id,assetId,item.mode==='group'?'group':'individual',item.unit,item.quantity,time,actor);
    if (shelves) {
     const location = resolveShelf(db,shelves[item.id]!,actor,time);
     if (!location) v.fail('INVALID_INPUT');
     const placement = r.run(db,`INSERT INTO pickup_placements(tag_id,version,location_id,actor_id,occurred_at,source)
       SELECT id,1,?,?,?,'place' FROM pickup_tags WHERE root_id=? AND part=0`,location.id,actor,time,lotId);
     if (placement.changes !== 1) v.fail('STORAGE_UNAVAILABLE');
    }
    if(assetId)r.run(db,'INSERT INTO active_asset_visits(asset_id,order_id,work_lot_id,started_at) VALUES(?,?,?,?)',assetId,row.id,lotId,time);
   }
   r.run(db,"UPDATE orders SET lifecycle='Registered',display_number=?,version=version+1,customer_snapshot_json=?,contact_snapshot_json=?,unit_snapshot_json=?,updated_at=?,updated_by=?,registered_at=?,registered_by=? WHERE id=? AND version=? AND lifecycle='Draft'",number,JSON.stringify(checked.customerSnapshot),checked.contactSnapshot?JSON.stringify(checked.contactSnapshot):null,checked.unitSnapshot?JSON.stringify(checked.unitSnapshot):null,time,actor,time,actor,row.id,row.version);
   const registered=r.orderRow(db,row.id);if(registered.lifecycle!=='Registered'||registered.version!==row.version+1)v.fail('CONFLICT');event(db,row.id,actor,time,'registered',row.id,row.version,registered.version,['lifecycle','number','snapshots','workLots']);return result(registered);
  });
 }
 function searchAssets(token:string,input:SearchAssetsInput) {v.keys(input,['accountId','kind','query','limit','offset']);const accountId=v.id(input.accountId),kind=v.kind(input.kind),query=v.text(input.query,160)?.toLowerCase()??'',pagination=v.page(input);return read(token,'assets:read',(db,scope)=>{scope(kind);accountRow(db,accountId,kind);const rows=r.many<r.AssetRow>(db,'SELECT * FROM assets WHERE account_id=? AND kind=? AND (?=\'\' OR instr(lower(display_number),?)>0) ORDER BY created_at DESC,id DESC LIMIT ? OFFSET ?',accountId,kind,query,query,pagination.limit+1,pagination.offset);return page(rows.map(row=>r.assetView(db,row)),pagination);});}
 function assetInput(input:GetAssetInput) {return {accountId:v.id(input.accountId),kind:v.kind(input.kind),id:v.id(input.id)};}
 function getAsset(token:string,input:GetAssetInput) {v.keys(input,['accountId','kind','id']);const fields=assetInput(input);return read(token,'assets:read',(db,scope)=>{scope(fields.kind);return r.assetView(db,r.assetRow(db,fields.accountId,fields.kind,fields.id));});}
 function assetHistory(token:string,input:AssetHistoryInput) {
  v.keys(input,['accountId','kind','id','limit','offset']);
  const fields=assetInput(input),pagination=v.page(input);
  return read(token,'assets:read',(db,scope)=>{
   scope(fields.kind);r.assetRow(db,fields.accountId,fields.kind,fields.id);
   type VisitRow=r.ItemRow & {visit_id:string;order_number:string;lifecycle:AssetVisit['lifecycle'];registered_at:number;tag:string|null;handover:string|null};
   const rows=r.many<VisitRow>(db,`SELECT i.*,${r.visitDefectsSelect},w.id visit_id,a.display_number asset_number,o.display_number order_number,o.lifecycle,o.registered_at,t.code tag,h.code handover
    FROM work_lots w JOIN order_items i ON i.id=w.order_item_id AND i.order_id=w.order_id JOIN orders o ON o.id=w.order_id
    LEFT JOIN assets a ON a.id=w.asset_id LEFT JOIN pickup_tags t ON t.root_id=w.id AND t.part=0
    LEFT JOIN pickup_handovers h ON h.tag_id=t.id WHERE w.asset_id=? AND o.account_id=? AND o.kind=? AND o.lifecycle<>'Draft'
    ORDER BY o.registered_at DESC,t.id DESC,o.id DESC,i.id DESC LIMIT ? OFFSET ?`,fields.id,fields.accountId,fields.kind,pagination.limit+1,pagination.offset);
   return page(rows.map((row):AssetVisit=>({visitId:row.visit_id,orderId:row.order_id,orderNumber:row.order_number,lifecycle:row.lifecycle,
    registeredAt:row.registered_at,tag:row.tag,handover:row.handover,item:r.itemView(row)})),pagination);
  });
 }
 return {searchOrders,getOrder,createDraft,updateDraft,addItem:(token:string,input:AddOrderItemInput)=>saveItem(token,input,false),updateItem:(token:string,input:UpdateOrderItemInput)=>saveItem(token,input,true),removeItem,reviewOrder,registerOrder,searchAssets,getAsset,assetHistory};
}
