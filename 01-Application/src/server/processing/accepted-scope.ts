import 'server-only';
import { qualityState, pendingRedo, qualityHead } from './quality-state';
import { leafSource, quantity } from './leaves';
import type { OrderProcessingSummary, QueueLot, QueueService } from '@/processing/queue-contract';
import type { CommercialSnapshot } from '@/service-pricing/pricing-contract';
import { one, many, type Sqlite } from '../customer-workspace/customer-repository';

const damaged = (): never => { throw new Error('STORAGE_UNAVAILABLE'); };
export const initialLotState = 'waiting' as const;
export type LotRow = Omit<QueueLot, 'tag' | 'shelf' | 'quality' | 'services' | 'treatments' | 'state' | 'mine' | 'assignee' | 'part' | 'version'> & { itemId: string; orderId: string; assetId: string | null };
export const lotSource = ` FROM orders o JOIN work_lots w ON w.order_id=o.id
  JOIN order_items i ON i.id=w.order_item_id AND i.order_id=o.id
  LEFT JOIN assets s ON s.id=w.asset_id WHERE o.lifecycle='Accepted' AND w.lifecycle='Registered'`;
export const lotColumns = `w.id,o.id orderId,i.id itemId,o.display_number orderNumber,s.display_number assetNumber,
  w.asset_id assetId,i.position,i.category,i.material,i.condition_note condition,i.observations,i.due_date dueDate,w.unit,w.quantity`;
type SavedLine = { id: string; itemId: string; serviceId: string; version: number; nameDe: string; nameRu: string; descriptionDe: string | null; descriptionRu: string | null };

export function assertQueueSnapshot(snapshot: CommercialSnapshot, orderId: string, head: { draft_id: string; draft_version: number; order_version: number; number: string }) {
  if (snapshot?.schemaVersion !== 1 || snapshot.orderId !== orderId || snapshot.orderNumber !== head.number ||
      snapshot.draftId !== head.draft_id || snapshot.draftVersion !== head.draft_version || snapshot.orderVersion !== head.order_version ||
      snapshot.agreement?.confirmed !== true || !Array.isArray(snapshot.items) || !Array.isArray(snapshot.lines)) damaged();
}

// Validate the whole operational scope of each order on this page, including siblings on another page.
// Descriptions were not duplicated in snapshot v1: its pinned immutable revision supplies them.
export function agreedWork(db: Sqlite, orderId: string) {
  const head = one<{ snapshot_json: string; draft_id: string; draft_version: number; order_version: number; number: string }>(db,
    'SELECT a.snapshot_json,a.draft_id,a.draft_version,a.order_version,o.display_number number FROM commercial_acceptances a JOIN orders o ON o.id=a.order_id WHERE a.order_id=?', orderId) ?? damaged();
  const snapshot: CommercialSnapshot = JSON.parse(head.snapshot_json);
  assertQueueSnapshot(snapshot, orderId, head);
  const lots = many<LotRow>(db, 'SELECT ' + lotColumns + lotSource + ' AND o.id=?', orderId);
  const lines = many<SavedLine>(db, `SELECT l.id,l.order_item_id itemId,l.service_id serviceId,l.service_version version,
    r.name_de nameDe,r.name_ru nameRu,r.description_de descriptionDe,r.description_ru descriptionRu
    FROM commercial_lines l JOIN service_catalog_revisions r ON r.service_id=l.service_id AND r.version=l.service_version
    WHERE l.order_id=? AND l.draft_id=?`, orderId, head.draft_id);
  if (!lots.length || lots.length !== snapshot.items.length || !lines.length || lines.length !== snapshot.lines.length) damaged();
  const items = new Map(lots.map(lot => [lot.itemId, lot]));
  const pending = new Map(lines.map(line => [line.id, line]));
  const scopes = new Map<string, QueueService[]>();
  const express = new Map<string, {surchargeCents:number; orderGrossCents:number}>();
  for (const item of snapshot.items) {
    const lot = items.get(item.id) ?? damaged();
    if (scopes.has(item.id) || item.orderId !== orderId || item.assetId !== lot.assetId || item.assetNumber !== lot.assetNumber ||
        item.unit !== lot.unit || item.quantity !== lot.quantity || item.dueDate !== lot.dueDate || item.category !== lot.category) damaged();
    scopes.set(item.id, []);
  }
  for (const line of snapshot.lines) {
    const ref = pending.get(line.id) ?? damaged();
    const lot = items.get(line.orderItemId) ?? damaged();
    if (ref.itemId !== lot.itemId || ref.serviceId !== line.serviceId || ref.version !== line.serviceVersion ||
        line.unit !== lot.unit || line.quantity !== lot.quantity || ref.nameDe !== line.nameDe || ref.nameRu !== line.nameRu) damaged();
    pending.delete(line.id);
    if (snapshot.expressFees?.[lot.itemId] === line.id) {
      if (!lot.dueDate || !Number.isSafeInteger(line.grossCents) || line.grossCents<=0) damaged();
      express.set(lot.itemId,{surchargeCents:line.grossCents,orderGrossCents:snapshot.calculation.grossCents});
      continue;
    }
    scopes.get(lot.itemId)!.push({ lineId: line.id, nameDe: line.nameDe, nameRu: line.nameRu, descriptionDe: ref.descriptionDe, descriptionRu: ref.descriptionRu });
  }
  if (pending.size || [...scopes.values()].some(services => !services.length)) damaged();
  if (express.size !== Object.keys(snapshot.expressFees ?? {}).length) damaged();
  return {services:scopes,express};
}

export function agreedServices(db:Sqlite,orderId:string) {
  return agreedWork(db,orderId).services;
}

// For a reception/management order card, return only the count and common production state.
export function orderProcessingSummary(db: Sqlite, orderId: string): OrderProcessingSummary {
  const scope=agreedServices(db,orderId);
  const leaves=many<{id:string;part:number;qty:number;unit:'pair'|'piece';itemId:string;issued:number}>(db,'SELECT w.id,slot.part,handover.id IS NOT NULL issued,'+quantity+' qty,w.unit,i.id itemId'+leafSource+' AND o.id=?',orderId);
  const required=leaves.reduce((total,leaf)=>total+(scope.get(leaf.itemId)?.length??0),0);
  const work=one<{finished:number;running:number;paused:number}>(db,`SELECT COUNT(*) FILTER (WHERE t.kind='finish') finished,
    COUNT(*) FILTER (WHERE t.kind IN ('start','resume')) running,COUNT(*) FILTER (WHERE t.kind='pause') paused
    FROM treatment_events t JOIN work_lots w ON w.id=t.root_id WHERE w.order_id=?
    AND NOT EXISTS (SELECT 1 FROM treatment_events n WHERE n.root_id=t.root_id AND n.part=t.part AND n.line_id=t.line_id AND n.version=t.version+1)`,orderId) ?? damaged();
  const counts=one<{lots:number; assigned:number; pairs:number; pieces:number}>(db,
    `SELECT COUNT(*) lots,COUNT(e.to_id) assigned,SUM(CASE WHEN w.unit='pair' THEN ${quantity} ELSE 0 END) pairs,
      SUM(CASE WHEN w.unit='piece' THEN ${quantity} ELSE 0 END) pieces`+leafSource+' AND o.id=?',orderId) ?? damaged();
  const quality={review:{pairs:0,pieces:0},ready:{pairs:0,pieces:0},rework:{pairs:0,pieces:0}};
  const handed={pairs:0,pieces:0};
  let started=false;
  for(const l of leaves){
    if(l.issued){handed[l.unit==='pair'?'pairs':'pieces']+=l.qty;continue;}
    const {status,results}=qualityState(db,l.id,l.part,scope.get(l.itemId)??damaged(),null);
    if(results.some(r=>r.v>0))started=true;
    if(status.stage!=='working')quality[status.stage][l.unit==='pair'?'pairs':'pieces']+=l.qty;
    if(status.stage==='rework'){
      const head=qualityHead(db,l.id,l.part);
      work.finished-=results.filter(r=>pendingRedo(head,r.id,r.v)).length;
    }
  }
  const covered=(s:'ready'|'review')=>quality[s].pairs+quality[s].pieces;
  const units=counts.pairs+counts.pieces;
  const handedCount=handed.pairs+handed.pieces;
  const production=handedCount>0?(handedCount===units?'HandedOver':'PartiallyHandedOver'):units>0&&covered('ready')===units?'ReadyForPickup':units>0&&covered('ready')+covered('review')===units?'QualityControl':started?'InProcessing':'Accepted';
  return {...counts,handed,quality,production,work:{...work,required},state:counts.assigned===0?'waiting':counts.assigned===counts.lots?'assigned':'partially_assigned'};
}
