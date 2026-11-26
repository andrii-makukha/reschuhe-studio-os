import type {CostRateCommand, OverheadCommand} from '../costing/contract';
import type {EquipmentCommand} from '../inventory/equipment';
import type {Material,MaterialCommand} from '../inventory/materials';
export const queueDueFilters = ['all', 'overdue', 'today', 'later', 'undated'] as const;
export type QueueDue = typeof queueDueFilters[number];
export type QueueState = 'all' | 'waiting' | 'assigned' | 'review-stop';
export type QueueScope = 'all' | 'mine' | 'available';
export type QueueQuery = { query: string; scope:QueueScope; due: QueueDue; state: QueueState; offset: number; limit: number };
export const initialQueueQuery: QueueQuery = { query: '', scope:'all', due: 'all', state: 'all', offset: 0, limit: 12 };

export interface QueueService {
  lineId: string;
  nameDe: string; nameRu: string;
  descriptionDe: string | null; descriptionRu: string | null;
}
export interface DryingPlace {id:string;name:string;capacity:number;busy:boolean;outOfOrder:boolean;loaded?:number}
export interface DryingState {placeId:string;name:string;version:number;started:number;ended:number|null}
export type DryingCommand =
  | {action:'dry-place-create';commandId:string;name:string;capacity:number}
  | {action:'dry-start'|'dry-end';commandId:string;lotId:string;expectedVersion:number;assignmentVersion:number;placeId:string};
export interface QueueLot {
  drying?:DryingState;
  express?: true; expressPrice?: {surchargeCents:number; orderGrossCents:number};
  id: string; orderNumber: string; assetNumber: string | null; position: number;
  state: 'waiting' | 'assigned'; version:number; part:number; assignee:string|null; mine:boolean; category: string; material: string | null; condition: string | null;
  observations: string | null; dueDate: string | null; unit: 'pair' | 'piece'; quantity: number;
  tag:string; shelf:string|null; reassignmentRequired?: true;
  review?: WorkReview;
  quality: QualityStatus; services: QueueService[]; treatments: Record<string,TreatmentStatus>;
}
export type QualityAction = 'qc-submit'|'qc-pass'|'qc-return';
export type QualityStage = 'working'|'review'|'rework'|'ready';
export interface QualityTask { reason:string; instruction:string; lines:string[] }
export interface QualityStatus {
  stage:QualityStage; version:number; scopeKey:string; canSubmit:boolean; selfReview:boolean;
  cycle:number; task:QualityTask|null;
}
export interface QualityCommand {
  action:QualityAction; lotId:string; expectedVersion:number; assignmentVersion:number; scopeKey:string; commandId:string;
  detail?:{lines?:string[];reason?:string;instruction?:string;selfReason?:string};
}
export interface QualityFact {version:number; kind:QualityAction; actor:string; at:number; reason:string|null; instruction:string|null; lines:string[]; selfReason:string|null}
export interface OrderProcessingSummary { production:'Accepted'|'InProcessing'|'QualityControl'|'ReadyForPickup'|'PartiallyHandedOver'|'HandedOver'; handed:{pairs:number;pieces:number}; quality:Record<'review'|'rework'|'ready',{pairs:number;pieces:number}>; work:{finished:number;running:number;paused:number;required:number}; state: QueueLot['state'] | 'partially_assigned'; lots: number; assigned:number; pairs:number; pieces:number }
export interface QueuePage {
  materials?:Material[]; dryingPlaces?:DryingPlace[]; lots: QueueLot[]; total: number; offset: number; limit: number; today: string; observedAt:number;
}

export type LotAction = 'claim' | 'assign' | 'transfer' | 'split';
export type LotCommand = { action:LotAction; lotId:string; expectedVersion:number; commandId:string; targetId?:string; reason?:string; first?:number; second?:number };
export type LotReceipt = {commandId:string; lotId:string; action:LotAction; version:number};
export type Target = {id:string; name:string};
export type ResponsibilityEvent = {version:number; action:LotAction; at:number; actor:string; fromName:string|null; toName:string|null; reason:string|null; first:number|null; second:number|null};

export type TreatmentAction = 'start' | 'pause' | 'resume' | 'finish';
export type TreatmentCommand = {
  action:TreatmentAction | 'stop-review'; lotId:string; lineId:string; assignmentVersion:number;
  expectedVersion:number; commandId:string; reason?:string;
};
export type WorkReviewDecision = 'await-client' | 'release';
export interface WorkReviewStep { kind:'stopped'|WorkReviewDecision; note:string; actor:string; at:number }
export interface WorkReview { id:number; lineId:string; kind:WorkReviewStep['kind']; requestedByMe:boolean; steps:WorkReviewStep[] }
export type ReviewCommand = {action:'decide-stop'; lotId:string; reviewId:number; decision:WorkReviewDecision; note:string; commandId:string};
export type ProcessingCommand = CostRateCommand | OverheadCommand | EquipmentCommand | MaterialCommand | DryingCommand | LotCommand | TreatmentCommand | QualityCommand | ReviewCommand;
export interface WorkerTime { name:string; closedMs:number; activeSince:number|null }
export interface TreatmentStatus {
  state:'running'|'paused'|'finished'|'redo'; attempt:number; version:number; reason:string|null; workers:WorkerTime[];
}
export interface TreatmentFact {
  version:number; action:TreatmentAction; at:number; actor:string; performer:string;
  review?:WorkReviewStep[];
  creditMs:number; reason:string|null; quantity:number; attempt:number;
}
