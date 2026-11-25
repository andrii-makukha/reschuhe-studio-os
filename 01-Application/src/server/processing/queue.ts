import {stockCards} from '../inventory/stock';
import 'server-only';
import {dryingState} from './drying-state';
import { zoneOf } from '@/pickup/reception-shelves';
import { initialQueueQuery, queueDueFilters, type QueueQuery, type QueueLot, type QueuePage } from '@/processing/queue-contract';
import { studioTimeZone } from '@/localization/formatting';
import { agreedWork, lotColumns, type LotRow } from './accepted-scope';
import { leafSource, leafId, quantity, canManage, eligible } from './leaves';
import { qualityState } from './quality-state';
import { readWorkReview } from './work-review';
import { workOnLot } from './treatment';
import { createStaffAccess } from '../staff-access/staff-access-service';
import { openReadonlyAccessDatabase } from '../database/access-database';
import type { DataSettings } from '../config/data-settings';
import { one, many } from '../customer-workspace/customer-repository';

class QueueError extends Error {
  constructor(readonly code: 'INVALID_INPUT' | 'STORAGE_UNAVAILABLE') { super(code); }
}
const invalid = (): never => { throw new QueueError('INVALID_INPUT'); };
const damaged = (): never => { throw new QueueError('STORAGE_UNAVAILABLE'); };
export function parseQueueQuery(input: Record<string, unknown>): QueueQuery {
  if (Object.keys(input).some(k => !Object.hasOwn(initialQueueQuery, k))) invalid();
  const value = { ...initialQueueQuery, ...input } as QueueQuery;
  if (typeof value.query !== 'string' || value.query.length > 32 || !/^[a-zA-Z0-9 -]*$/.test(value.query) ||
      !queueDueFilters.includes(value.due) || !['all', 'waiting','assigned','review-stop'].includes(value.state) || !['all','mine','available'].includes(value.scope) ||
      !Number.isSafeInteger(value.offset) || value.offset < 0 ||
      !Number.isSafeInteger(value.limit) || value.limit < 1 || value.limit > 30) invalid();
  return { ...value, query: value.query.trim().toUpperCase() };
}

export function readProcessingQueue(settings: DataSettings, runtimeInstanceId: string, token: string, input: Record<string, unknown>, now = Date.now()): QueuePage {
  const connection = openReadonlyAccessDatabase(settings);
  const auth = createStaffAccess(settings, { runtimeInstanceId, now: () => now });
  try {
    const db = connection.sqlite;
    db.function('physical_shelf_number', {deterministic:true}, (code, name) =>
      typeof name==='string' && zoneOf(name) ? name : String(code));
    return db.transaction(() => {
      const actor = auth.authorizeInTransaction(db, connection.environment.datasetId, token, 'processing:read');
      const filter = parseQueueQuery(input);
      const today = new Intl.DateTimeFormat('sv-SE', { timeZone: studioTimeZone, year:'numeric',month:'2-digit',day:'2-digit' }).format(now);
      const clauses: string[] = ['handover.id IS NULL'], args: string[] = [];
      if (filter.query) { clauses.push("(instr(o.display_number,?)=1 OR instr(s.display_number,?)=1)"); args.push(filter.query, filter.query); }
      const due="coalesce((SELECT b.promised_day FROM express_bookings b WHERE b.item_id=i.id LIMIT 1),i.due_date)";
      const dates = {overdue:'<', today:'=', later:'>'} as const;
      if (filter.due === 'undated') clauses.push(due+' IS NULL');
      else if (filter.due !== 'all') { clauses.push(due+' ' + dates[filter.due] + ' ?'); args.push(today); }
      const management=canManage(db,actor.employeeId);
      if (!management) { clauses.push('(e.to_id IS NULL OR e.to_id=?)'); args.push(actor.employeeId); }
      if (filter.scope==='mine') { clauses.push('e.to_id=?'); args.push(actor.employeeId); }
      if (filter.scope==='available' || filter.state==='waiting') clauses.push('e.to_id IS NULL');
      if (filter.state==='review-stop') clauses.push("(SELECT kind FROM work_reviews WHERE root_id=w.id AND part=slot.part ORDER BY id DESC LIMIT 1) IN ('stopped','await-client')");
      if (filter.state==='assigned') clauses.push('e.to_id IS NOT NULL');
      const source = leafSource + (clauses.length ? ' AND ' + clauses.join(' AND ') : '');
      const total = one<{n:number}>(db, 'SELECT COUNT(*) n' + source, ...args)!.n;
      const offset = filter.offset < total ? filter.offset : Math.max(0, Math.floor((total - 1) / filter.limit) * filter.limit);
      const rows = many<LotRow & {promisedDay:string|null;tag:string|null;shelf:string|null;slotId:string; leafQty:number; part:number; version:number; ownerId:string|null; assignee:string|null}>(db,
        'SELECT ' + lotColumns + ', '+due+' promisedDay' + ',visit_tag.code tag,(SELECT physical_shelf_number(s.code,s.name) FROM pickup_placements p JOIN pickup_locations s ON s.id=p.location_id WHERE p.tag_id=visit_tag.id ORDER BY p.version DESC LIMIT 1) shelf,'+leafId+' slotId,'+quantity+' leafQty,slot.part,coalesce(e.version,0) version,e.to_id ownerId,owner.display_name assignee' + source +
         ` ORDER BY (${due} IS NOT NULL AND ${due}<?) DESC,
            EXISTS(SELECT 1 FROM commercial_acceptances a WHERE a.order_id=o.id AND json_extract(a.snapshot_json,'$.expressFees."'||i.id||'"') IS NOT NULL) DESC,
            ${due} IS NULL,${due},o.display_number,i.position,w.id,slot.part LIMIT ? OFFSET ?`, ...args, today, filter.limit, offset);
      const services = new Map<string, ReturnType<typeof agreedWork>>();
      const lots: QueueLot[] = rows.map(row => {
        if (!services.has(row.orderId)) services.set(row.orderId, agreedWork(db, row.orderId));
        const work=services.get(row.orderId)!;
        const express=work.express.get(row.itemId);
        const scope=work.services.get(row.itemId) ?? damaged();
        const quality=qualityState(db,row.id,row.part,scope,management?actor.employeeId:null).status;
        const transferable=quality.stage==='working'||quality.stage==='rework';
        const needsOwner=management&&transferable&&row.ownerId&&!one(db,'SELECT 1'+eligible+' AND a.id=?',row.ownerId);
        const drying=dryingState(db,row.id,row.part);
        return { ...(drying?{drying}:{}),review:readWorkReview(db,row.id,row.part,actor.employeeId), ...(express?{express:true as const,...(management?{expressPrice:express}:{})}:{}), tag:row.tag??damaged(),shelf:row.shelf,...(needsOwner?{reassignmentRequired:true as const}:{}), quality,id:row.slotId, version:row.version, part:row.part, mine:row.ownerId===actor.employeeId, assignee:row.assignee, orderNumber:row.orderNumber, assetNumber:row.assetNumber, position:row.position, state:row.ownerId ? 'assigned' : 'waiting',
          category:row.category, material:row.material, condition:row.condition, observations:row.observations,
          unit:row.unit, quantity:row.leafQty, treatments:workOnLot(db,row.id,row.part,actor.employeeId,management), dueDate:row.promisedDay, services:scope };
      });
      const dryingPlaces=many<{id:string;name:string;capacity:number;occupied:number}>(db,`SELECT p.id,p.name,p.capacity,
        EXISTS(SELECT 1 FROM drying_sessions s WHERE s.place_id=p.id AND s.ended IS NULL) occupied
        FROM drying_places p ORDER BY p.name,p.id`).map(({occupied,...p})=>({...p,busy:!!occupied}));
      return { materials:stockCards(db),dryingPlaces,lots, total, offset, limit:filter.limit, today, observedAt:now };
    }).deferred();
  } finally { connection.close(); }
}
