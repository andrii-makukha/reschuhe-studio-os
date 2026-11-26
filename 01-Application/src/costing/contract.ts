export type CostRateCommand = {
  action:'cost-rate'; workerId:string; cents:number; expectedVersion:number; commandId:string;
};
export interface WorkerRate {
  id:string; name:string; cents:number|null; version:number; since:number|null;
}
export interface OverheadBasis {
  version: number;
  budgetCents: number;
  capacityHundredths: number;
}
export interface OverheadPolicy extends OverheadBasis { since: number }
export type OverheadCommand = {
  action: 'cost-set-overhead'; commandId: string; expectedVersion: number; budgetCents: number; capacityHundredths: number;
};
export interface OverheadShare extends OverheadBasis { workMs: number; cents: number }
export interface DirectServiceCost {
  lineId:string; position:number; nameDe:string; nameRu:string; rework:boolean;
  quantity:number; unit:'pair'|'piece'; workMs:number; volume:number; laborCents:number|null; materialCents:number|null; totalCents:number|null;
  missingRateMs:number; unpricedVolume:number;
}
export interface ServiceCost extends DirectServiceCost {
  missingOverheadMs: number;
  overheadCents: number | null;
  fullCents: number | null;
  overheadShares: OverheadShare[];
}
export interface DirectOrderCost {
  number:string; closedAt:number|null; lines:DirectServiceCost[]; unattributedVolume:number;
  initialCents:number|null; reworkCents:number|null; totalCents:number|null;
}
export interface OrderCost extends DirectOrderCost {
  lines: ServiceCost[];
  overheadCents: number | null;
  fullCents: number | null;
  legacyDirectOnly: boolean;
}
export interface CostOrderOption {id:string; number:string}
