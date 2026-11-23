import { randomUUID } from 'node:crypto';
import type { DataSettings } from '../../src/server/config/data-settings';
import { pickupAction } from '../../src/server/pickup/pickup-service';
import type { PickupReceipt, Shelf } from '../../src/pickup/pickup-contract';

export function ensureTestShelf(settings:DataSettings, instance:string, token:string, clock?:number) {
  const shelves = pickupAction(settings,instance,token,{action:'pickup-locations',query:'P-'},'pickup-locations',clock) as Shelf[];
  if (shelves.length) return shelves[0]!.code;
  const created = pickupAction(settings,instance,token,{action:'pickup-new-location',name:'TEST intake',commandId:randomUUID()},'pickup-new-location',clock) as PickupReceipt;
  return created.code;
}
