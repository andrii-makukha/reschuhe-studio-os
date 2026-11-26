import 'server-only';
import {equipmentKinds,type EquipmentItem,type EquipmentList,type EquipmentIncident} from '@/inventory/equipment';
import {many,one,run,type Sqlite} from '../customer-workspace/customer-repository';
import {dueDate,text} from '../order-workspace/order-validation';
import {canManage} from '../processing/leaves';
import {keys,fail,uuid,type Input} from '../processing/lot-request';

type EquipmentEvent = {item_id:string;version:number;kind:'fault'|'repair';command_id:string;at:number;actor:string;responsible:string|null;note:string};
export function lastEquipmentEvent(db:Sqlite,itemId:string) {
  return one<EquipmentEvent>(db,'SELECT * FROM equipment_events WHERE item_id=? ORDER BY version DESC LIMIT 1',itemId);
}

function assignees(db:Sqlite,actor:string) {
  // An operator may route a fault to a shift lead. Only management gets the full list of studio staff.
  return many<{id:string;name:string}>(db,`SELECT a.id,a.display_name name FROM employee_accounts a
    WHERE a.active=1 AND (a.id=? OR EXISTS(SELECT 1 FROM employee_roles r WHERE r.employee_id=a.id
      AND (r.role='Management' OR (? AND r.role IN ('Reception','ProcessingEmployee')))))
    ORDER BY a.display_name,a.id`,actor,Number(canManage(db,actor)));
}
export function readEquipment(db:Sqlite,actor:string,now:number):EquipmentList {
  const items=many<EquipmentItem>(db,`SELECT i.id,i.kind,coalesce(p.name,i.name) name,i.replace_on replaceOn,p.capacity,
    coalesce(e.version,0) version,CASE WHEN e.kind='fault' THEN e.at END since,
    CASE WHEN e.kind='fault' THEN e.note END reason,a.display_name responsible
    FROM equipment_items i LEFT JOIN drying_places p ON p.id=i.drying_place_id
    LEFT JOIN equipment_events e ON e.item_id=i.id AND e.version=(SELECT max(v.version) FROM equipment_events v WHERE v.item_id=i.id)
    LEFT JOIN employee_accounts a ON a.id=e.responsible
    ORDER BY (e.kind IS 'fault') DESC,(i.kind='dryer') DESC,name,i.id`);
  return {observedAt:now,items,assignees:assignees(db,actor)};
}
export function equipmentHistory(db:Sqlite,input:Input) {
  keys(input,['action','itemId','before']);
  const {itemId}=input,before=input.before??Number.MAX_SAFE_INTEGER;
  if(typeof itemId!=='string'||!uuid.test(itemId)||typeof before!=='number'||!Number.isSafeInteger(before)||before<1)return fail('INVALID_INPUT');
  if(!one(db,'SELECT 1 FROM equipment_items WHERE id=?',itemId))return fail('NOT_AVAILABLE');
  const rows=many<EquipmentIncident>(db,`SELECT f.version,f.at started,f.note reason,reporter.display_name reporter,
    lead.display_name responsible,r.at ended,r.note repair,technician.display_name repairedBy
    FROM equipment_events f JOIN employee_accounts reporter ON reporter.id=f.actor
    JOIN employee_accounts lead ON lead.id=f.responsible
    LEFT JOIN equipment_events r ON r.item_id=f.item_id AND r.version=f.version+1 AND r.kind='repair'
    LEFT JOIN employee_accounts technician ON technician.id=r.actor
    WHERE f.item_id=? AND f.kind='fault' AND f.version<? ORDER BY f.version DESC LIMIT 21`,itemId,before);
  return {items:rows.slice(0,20),next:rows.length>20?rows[19]!.version:null};
}
export function registerEquipment(db:Sqlite,actor:string,input:Input) {
  keys(input,['action','commandId','kind','name','replaceOn']);
  const {action,commandId,kind}=input;
  if(typeof commandId!=='string'||!uuid.test(commandId)||!equipmentKinds.some(value=>kind===value)||typeof kind!=='string')return fail('INVALID_INPUT');
  const name=text(input.name,80,true)!,replaceOn=dueDate(input.replaceOn);
  const old=one<{id:string;kind:string;name:string|null;replace_on:string|null;created_by:string|null}>(db,
    'SELECT * FROM equipment_items WHERE id=? OR (kind=? AND name=?)',commandId,kind,name);
  if(old) {
    if(old.id!==commandId||old.kind!==kind||old.name!==name||old.replace_on!==replaceOn||old.created_by!==actor)return fail('CONFLICT');
  } else run(db,'INSERT INTO equipment_items(id,kind,name,replace_on,created_by) VALUES(?,?,?,?,?)',commandId,kind,name,replaceOn,actor);
  return {action,commandId,itemId:commandId};
}
export function recordEquipmentEvent(db:Sqlite,actor:string,now:number,input:Input) {
  const {action,commandId,itemId,expectedVersion}=input;
  const fault=action==='equipment-fault',kind=fault?'fault':'repair';
  keys(input,['action','commandId','itemId','expectedVersion','note',...(fault?['responsibleId']:[])]);
  if(typeof commandId!=='string'||!uuid.test(commandId)||typeof itemId!=='string'||!uuid.test(itemId)||
     typeof expectedVersion!=='number'||!Number.isSafeInteger(expectedVersion)||expectedVersion<0)return fail('INVALID_INPUT');
  const note=text(input.note,400,true)!,responsible=fault?(input.responsibleId??actor):null;
  if(responsible!==null&&(typeof responsible!=='string'||!uuid.test(responsible)))return fail('INVALID_INPUT');
  const receipt={action,commandId,itemId,version:expectedVersion+1};
  const replay=one<EquipmentEvent>(db,'SELECT * FROM equipment_events WHERE command_id=?',commandId);
  if(replay){
    if(replay.actor!==actor||replay.item_id!==itemId||replay.version!==receipt.version||replay.kind!==kind||
       replay.responsible!==responsible||replay.note!==note)return fail('CONFLICT');
    return receipt;
  }
  const item=one<{drying_place_id:string|null}>(db,'SELECT drying_place_id FROM equipment_items WHERE id=?',itemId);
  if(!item)return fail('NOT_AVAILABLE');
  const last=lastEquipmentEvent(db,itemId);
  if(expectedVersion!==(last?.version??0)||fault===(last?.kind==='fault'))return fail('CONFLICT');
  if(responsible&&!assignees(db,actor).some(person=>person.id===responsible))return fail('INVALID_TARGET');
  if(now<(last?.at??0)||(item.drying_place_id&&one(db,
    'SELECT 1 FROM drying_sessions WHERE place_id=? AND (started>? OR ended>?) LIMIT 1',item.drying_place_id,now,now)))return fail('CLOCK_CONFLICT');
  run(db,`INSERT INTO equipment_events(item_id,version,kind,command_id,at,actor,responsible,note)
    VALUES(?,?,?,?,?,?,?,?)`,itemId,receipt.version,kind,commandId,now,actor,responsible,note);
  return receipt;
}
