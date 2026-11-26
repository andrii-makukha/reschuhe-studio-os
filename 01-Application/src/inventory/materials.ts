import type {ProfileChange} from './profile';
export interface Material {
  id: string;
  name: string;
  productCode:string|null; labelRu?:string;labelDe?:string;
  bottleMl: number;
  received: number;
  used: number;
  initialUse:number; reworkUse:number;
  adjustment:number; latestCountDelta:number|null;
  balance: number;
  version: number;
}
export type MaterialCommand = ProfileChange
  | {action:'material-count';commandId:string;materialId:string;expectedVersion:number;counted:number;reason:CountReason;note:string}
  | {action:'material-create'; commandId:string; name:string; bottleMl:number; productCode:string|null}
  | {action:'material-receive'; commandId:string; materialId:string; expectedVersion:number; bottles:number; cents:number}
  | {action:'material-use'; commandId:string; materialId:string; expectedVersion:number; amount:number; lotId:string; assignmentVersion:number; lineId:string; qualityVersion:number};

// Amounts in the ledger are hundredths of one ml; prices are euro cents.
export function hundredths(text:string) {
  const parts=/^(\d{1,8})(?:[.,](\d{1,2}))?$/.exec(text.trim());
  return parts ? Number(parts[1])*100+Number((parts[2]??'').padEnd(2,'0')) : NaN;
}

export type CountReason='matched'|'damage'|'shortage'|'return'|'surplus';
export function countReasons(delta:number):readonly CountReason[]{
  if(delta===0)return ['matched'];
  return delta<0?['shortage','damage']:['return','surplus'];
}

export interface StockEntry {
  countReason:CountReason|null; countNote:string|null; counted:number|null;
  at:number; delta:number; bottles:number|null; cents:number|null;
  position:number|null; part:number|null; assetNumber:string|null;
  pairs:number|null; orderNumber:string|null; actor:string; serviceDe:string|null; serviceRu:string|null; qualityVersion:number|null; returnReason:string|null;
}
