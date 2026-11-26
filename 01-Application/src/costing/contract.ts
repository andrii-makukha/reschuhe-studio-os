export type CostRateCommand = {
  action:'cost-rate'; workerId:string; cents:number; expectedVersion:number; commandId:string;
};
export interface WorkerRate {
  id:string; name:string; cents:number|null; version:number; since:number|null;
}
export interface ServiceCost {
  lineId:string; position:number; nameDe:string; nameRu:string; rework:boolean;
  quantity:number; unit:'pair'|'piece'; workMs:number; volume:number; laborCents:number|null; materialCents:number|null; totalCents:number|null;
  missingRateMs:number; unpricedVolume:number;
}
export interface OrderCost {
  number:string; closedAt:number|null; lines:ServiceCost[]; unattributedVolume:number;
  initialCents:number|null; reworkCents:number|null; totalCents:number|null;
}
export interface CostOrderOption {id:string; number:string}
