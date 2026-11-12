export interface Shelf {
  code: string;
  name: string | null;
}
export interface PickupLot {
  tag: string;
  position: number;
  part: number;
  asset: string | null;
  unit: 'pair' | 'piece';
  quantity: number;
  category: string;
  ready: boolean;
  qualityVersion: number;
  placementVersion: number;
  shelf: Shelf | null;
  issued: { code: string; at: number; recipient: string; employee: string } | null;
}
export interface PickupOrder {
  orderId: string;
  number: string;
  lots: PickupLot[];
  replacements: string[];
}
export type PickupCommand =
  | {action:'pickup-new-location'; commandId:string; name:string}
  | {action:'pickup-place'; commandId:string; orderId:string; tag:string; expectedVersion:number; shelf:string}
  | {action:'pickup-issue'; commandId:string; orderId:string; tag:string; expectedVersion:number; qualityVersion:number; recipient:string; verified:true};
export type PickupAction = PickupCommand['action'] | 'pickup-order' | 'pickup-scan' | 'pickup-locations';
export interface PickupReceipt { action:PickupCommand['action']; commandId:string; code:string; tag:string|null; orderId:string|null }

export function isPickupCommand(value:{action:string}):value is PickupCommand {
  return ['pickup-new-location','pickup-place','pickup-issue'].includes(value.action);
}
export function isPickupAction(value:unknown):value is PickupAction {
  return typeof value==='string' && ['pickup-order','pickup-scan','pickup-locations','pickup-new-location','pickup-place','pickup-issue'].includes(value);
}
export function validTag(value:string) {
  const parts=/^T-(\d{6,12})-(\d{2})$/.exec(value);
  if(!parts) return false;
  const serial=Number(parts[1]);
  return serial>0 && String(serial).padStart(6,'0')===parts[1] && Number(parts[2])===98-(serial%97)*100%97;
}
export function validShelf(value:string) {
  const digits=/^P-(\d{4,12})$/.exec(value)?.[1];
  return !!digits && Number(digits)>0 && String(Number(digits)).padStart(4,'0')===digits;
}
export function pickupCounts(lots:PickupLot[],unit:PickupLot['unit']){
  let total=0,issued=0;
  for(const lot of lots) if(lot.unit===unit){total+=lot.quantity;if(lot.issued)issued+=lot.quantity;}
  return {total,issued,remaining:total-issued};
}
