export const queueDueFilters = ['all', 'overdue', 'today', 'later', 'undated'] as const;
export type QueueDue = typeof queueDueFilters[number];
export type QueueState = 'all' | 'waiting' | 'assigned';
export type QueueScope = 'all' | 'mine' | 'available';
export type QueueQuery = { query: string; scope:QueueScope; due: QueueDue; state: QueueState; offset: number; limit: number };
export const initialQueueQuery: QueueQuery = { query: '', scope:'all', due: 'all', state: 'all', offset: 0, limit: 12 };

export interface QueueService {
  lineId: string;
  nameDe: string; nameRu: string;
  descriptionDe: string | null; descriptionRu: string | null;
}
export interface QueueLot {
  id: string; orderNumber: string; assetNumber: string | null; position: number;
  state: 'waiting' | 'assigned'; version:number; part:number; assignee:string|null; mine:boolean; category: string; material: string | null; condition: string | null;
  observations: string | null; dueDate: string | null; unit: 'pair' | 'piece'; quantity: number;
  services: QueueService[]; treatments: Record<string,TreatmentStatus>;
}
export interface OrderProcessingSummary { work:{finished:number;running:number;paused:number;required:number}; state: QueueLot['state'] | 'partially_assigned'; lots: number; assigned:number; pairs:number; pieces:number }
export interface QueuePage {
  lots: QueueLot[]; total: number; offset: number; limit: number; today: string; observedAt:number;
}

export type LotAction = 'claim' | 'assign' | 'transfer' | 'split';
export type LotCommand = { action:LotAction; lotId:string; expectedVersion:number; commandId:string; targetId?:string; reason?:string; first?:number; second?:number };
export type LotReceipt = {commandId:string; lotId:string; action:LotAction; version:number};
export type Target = {id:string; name:string};
export type ResponsibilityEvent = {version:number; action:LotAction; at:number; actor:string; fromName:string|null; toName:string|null; reason:string|null; first:number|null; second:number|null};

export type TreatmentAction = 'start' | 'pause' | 'resume' | 'finish';
export type TreatmentCommand = {
  action:TreatmentAction; lotId:string; lineId:string; assignmentVersion:number;
  expectedVersion:number; commandId:string; reason?:string;
};
export type ProcessingCommand = LotCommand | TreatmentCommand;
export interface WorkerTime { name:string; closedMs:number; activeSince:number|null }
export interface TreatmentStatus {
  state:'running'|'paused'|'finished'; version:number; reason:string|null; workers:WorkerTime[];
}
export interface TreatmentFact {
  version:number; action:TreatmentAction; at:number; actor:string; performer:string;
  creditMs:number; reason:string|null; quantity:number; attempt:number;
}
