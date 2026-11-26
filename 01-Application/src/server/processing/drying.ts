import 'server-only';
import type {DataSettings} from '../config/data-settings';
import {openAccessDatabase} from '../database/access-database';
import {createStaffAccess} from '../staff-access/staff-access-service';
import {one,run} from '../customer-workspace/customer-repository';
import {stateAfter} from '@/shifts/shift-contract';
import {effectiveHead} from '../shifts/effective-ledger';
import {address,fail,indexed,keys,uuid,type Input} from './lot-request';
import {canManage,quantity,leafSource} from './leaves';
import {openTreatmentPredicate} from './treatment-schema';
import {qualityHead} from './quality-state';
import {assertReviewAllowsWork} from './work-review';
import {lastEquipmentEvent} from '../inventory/equipment';
import {dryingState} from './drying-state';

export function dryingAction(settings:DataSettings,instance:string,token:string,input:Input,clock?:number) {
  const c=openAccessDatabase(settings);
  try {
    const db=c.sqlite;
    return db.transaction(()=>{
      const now=clock??Date.now(),{action,commandId}=input;
      const configuring=action==='dry-place-create';
      const auth=createStaffAccess(settings,{runtimeInstanceId:instance,now:()=>now});
      const actor=auth.authorizeInTransaction(db,c.environment.datasetId,token,configuring?'processing:assign':'processing:work').employeeId;
      if(typeof commandId!=='string'||!uuid.test(commandId))return fail('INVALID_INPUT');
      if(configuring) {
        keys(input,['action','commandId','name','capacity']);
        const {capacity}=input,name=typeof input.name==='string'?input.name.trim().normalize('NFC'):'';
        if (!name || name.length>60 || /[\p{Cc}\p{Cf}]/u.test(name) || typeof capacity!=='number' || !Number.isSafeInteger(capacity) || capacity<1 || capacity>10000) return fail('INVALID_INPUT');
        const old=one<{id:string;name:string;capacity:number;created_by:string}>(db,'SELECT * FROM drying_places WHERE id=? OR name=?',commandId,name);
        if (old) {
          if(old.id!==commandId || old.name!==name || old.capacity!==capacity || old.created_by!==actor)return fail('CONFLICT');
        } else run(db,'INSERT INTO drying_places(id,name,capacity,created_by) VALUES(?,?,?,?)',commandId,name,capacity,actor);
        return {action,commandId,placeId:commandId};
      }
      keys(input,['action','commandId','lotId','expectedVersion','assignmentVersion','placeId']);
      const {root,part,lotId}=address(input.lotId),{expectedVersion,assignmentVersion,placeId}=input;
      if(typeof placeId!=='string'||!uuid.test(placeId)||typeof expectedVersion!=='number'||!Number.isSafeInteger(expectedVersion)||expectedVersion<0||
        typeof assignmentVersion!=='number'||!Number.isSafeInteger(assignmentVersion)||assignmentVersion<1)return fail('INVALID_INPUT');
      const leaf=indexed(db,root,part),put=action==='dry-start';
      if(!leaf || (leaf.owner!==actor && (put||!canManage(db,actor))))return fail('NOT_AVAILABLE');
      const receipt={action,commandId,lotId,version:expectedVersion+1};
      const replay=one<{id:string;root_id:string;part:number;place_id:string;version:number;assignment_version:number;placed_by:string;removed_by:string|null}>(db,
        'SELECT * FROM drying_sessions WHERE id=? OR removal_id=?',commandId,commandId);
      if(replay){
        if(replay.root_id!==root||replay.part!==part||replay.place_id!==placeId||replay.assignment_version!==assignmentVersion||
          (replay.id===commandId)!==put || (put?replay.placed_by:replay.removed_by)!==actor || expectedVersion!==(put?replay.version-1:replay.version))return fail('CONFLICT');
        return receipt;
      }
      const shift=effectiveHead(db,actor);
      if(stateAfter(shift?.action)!=='working')return fail('SHIFT_REQUIRED');
      const last=dryingState(db,root,part);
      if ((last?.version??0)!==expectedVersion || assignmentVersion!==leaf.version)return fail('CONFLICT');
      if(now<Math.max(shift!.at,leaf.assignedAt,last?.ended??last?.started??0))return fail('CLOCK_CONFLICT');
      const condition=lastEquipmentEvent(db,placeId);
      if(now<(condition?.at??0))return fail('CLOCK_CONFLICT');
      if(!put){
        if(!last || last.ended!==null || last.placeId!==placeId)return fail('CONFLICT');
        run(db,'UPDATE drying_sessions SET ended=?,removed_by=?,removal_id=? WHERE root_id=? AND part=? AND ended IS NULL',now,actor,commandId,root,part);
        return receipt;
      }
      if(last && last.ended===null)return fail('DRYING_ACTIVE');
      assertReviewAllowsWork(db,root,part,now);
      const quality=qualityHead(db,root,part);
      if(quality && quality.kind!=='qc-return')return fail('NOT_READY');
      if(now<(quality?.occurred_at??0) || one(db,'SELECT 1 FROM treatment_events WHERE root_id=? AND part=? AND occurred_at>? LIMIT 1',root,part,now))return fail('CLOCK_CONFLICT');
      if(one(db,'SELECT 1 FROM treatment_events t WHERE t.root_id=? AND t.part=? AND '+openTreatmentPredicate,root,part))return fail('PAUSE_REQUIRED');
      const lot=one<{qty:number;unit:string}>(db,'SELECT '+quantity+' qty,w.unit'+leafSource+' AND w.id=? AND slot.part=? AND handover.id IS NULL',root,part);
      const place=one<{capacity:number}>(db,'SELECT capacity FROM drying_places WHERE id=?',placeId);
      if(!place||!lot||lot.unit!=='pair'||lot.qty>place.capacity)return fail('INVALID_TARGET');
      if(condition?.kind==='fault')return fail('EQUIPMENT_FAULT');
      if(one(db,'SELECT 1 FROM drying_sessions WHERE place_id=? AND ended IS NULL',placeId))return fail('DRY_PLACE_BUSY');
      if(one(db,'SELECT 1 FROM drying_sessions WHERE place_id=? AND ended>?',placeId,now))return fail('CLOCK_CONFLICT');
      run(db,`INSERT INTO drying_sessions(id,place_id,root_id,part,assignment_version,version,quantity,started,placed_by)
        VALUES(?,?,?,?,?,?,?,?,?)`,commandId,placeId,root,part,assignmentVersion,expectedVersion+1,lot.qty,now,actor);
      return receipt;
    }).immediate();
  } finally {c.close();}
}
