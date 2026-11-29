import 'server-only';
import {one,type Sqlite} from '../customer-workspace/customer-repository';
import {leafSource} from './leaves';

export type Input=Record<string,unknown>;
type ErrorCode='MAIL_ADDRESS_IN_USE'|'MAIL_UNCONFIGURED'|'MAIL_CONFIG_INVALID'|'MAIL_REVIEW_REQUIRED'|'CARD_PHOTO_LIMIT'|'EQUIPMENT_FAULT'|'STOCK_SHORT'|'DRYING_ACTIVE'|'DRY_PLACE_BUSY'|'GENERAL_ACTIVE'|'REVIEW_REQUIRED'|'INVALID_INPUT'|'CONFLICT'|'FORBIDDEN'|'NOT_AVAILABLE'|'INVALID_TARGET'|'SPLIT_NOT_ALLOWED'|'COMMAND_EXPIRED'|'SHIFT_REQUIRED'|'ACTIVE_SERVICE'|'CORRECTION_PENDING'|'SELF_REVIEW'|'SHIFT_OVERLAP'|'SERVICE_OVERLAP'|'INVALID_INTERVAL'|'INVALID_END'|'PAUSE_REQUIRED'|'WORKER_BUSY'|'LOT_BUSY'|'CLOCK_CONFLICT'|'INVALID_TAG'|'INVALID_SHELF'|'ALREADY_ISSUED'|'RETIRED_TAG'|'NOT_READY'|'WRONG_ORDER'|'NOT_HANDED_OVER'|'ASSET_ACTIVE'|'ARCHIVED'|'CLAIM_CLOSED';
export class ResponsibilityError extends Error { constructor(readonly code:ErrorCode){super(code);} }
export const fail=(code:ErrorCode):never=>{throw new ResponsibilityError(code);};
export const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export function keys(input:Input, allowed:string[]){if(Object.keys(input).some(key=>!allowed.includes(key)))fail('INVALID_INPUT');}
export function address(value:unknown){
  if(typeof value!=='string')return fail('INVALID_INPUT');
  const parts=value.split('.');
  if(!uuid.test(parts[0]!) || parts.length>2 || parts.length===2 && !['1','2'].includes(parts[1]!)) return fail('INVALID_INPUT');
  return {root:parts[0]!,part:Number(parts[1]??0),lotId:value};
}
export function indexed(db:Sqlite,root:string,part:number){
 return one<{orderId:string;owner:string|null;version:number;quantity:number;mode:string;itemId:string;assignedAt:number}>(db,
  'SELECT o.id orderId,e.to_id owner,coalesce(e.version,0) version,w.quantity,w.mode,i.id itemId,e.occurred_at assignedAt'+leafSource+' AND w.id=? AND slot.part=?',root,part);
}
