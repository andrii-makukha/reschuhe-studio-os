import {countReasons,type CountReason} from '@/inventory/materials';
import {one,run,type Sqlite} from '../customer-workspace/customer-repository';
import {fail,keys,uuid,type Input} from '../processing/lot-request';

export function recordStockCount(db:Sqlite, actor:string, at:number, input:Input) {
  keys(input,['action','commandId','materialId','expectedVersion','counted','reason','note']);
  const {commandId,materialId,expectedVersion,counted,reason}=input;
  if(typeof materialId!=='string'||!uuid.test(materialId)||typeof commandId!=='string'||!uuid.test(commandId)||
     typeof expectedVersion!=='number'||!Number.isSafeInteger(expectedVersion)||expectedVersion<0||
     typeof counted!=='number'||!Number.isSafeInteger(counted)||counted<0||counted>9999999999||
     typeof input.note!=='string'||input.note.length>400||/[\p{Cc}\p{Cf}]/u.test(input.note))return fail('INVALID_INPUT');
  const note=input.note.trim().normalize('NFC');
  const version=expectedVersion+1;
  const receipt={action:'material-count',commandId,materialId,version};
  const prior=one<{material_id:string;actor:string;version:number;counted:number|null;count_reason:CountReason|null;count_note:string|null}>(
    db,'SELECT material_id,actor,version,counted,count_reason,count_note FROM stock_movements WHERE id=?',commandId);
  if(prior){
    if(prior.actor!==actor||prior.material_id!==materialId||prior.version!==version||prior.counted!==counted||
       prior.count_reason!==reason||(prior.count_note??'')!==note)return fail('CONFLICT');
    return receipt;
  }
  const head=one<{balance:number;version:number}>(db,`SELECT COALESCE(SUM(e.delta),0) balance,COALESCE(MAX(e.version),0) version
    FROM stock_materials m LEFT JOIN stock_movements e ON e.material_id=m.id WHERE m.id=? GROUP BY m.id`,materialId);
  if(!head)return fail('NOT_AVAILABLE');
  if(head.version!==expectedVersion)return fail('CONFLICT');
  const delta=counted-head.balance;
  if(!countReasons(delta).some(value=>value===reason)||Boolean(note)!==Boolean(delta))return fail('INVALID_INPUT');
  run(db,`INSERT INTO stock_movements(id,material_id,version,delta,counted,count_reason,count_note,actor,at)
    VALUES(?,?,?,?,?,?,?,?,?)`,commandId,materialId,version,delta,counted,reason as CountReason,note||null,actor,at);
  return receipt;
}
