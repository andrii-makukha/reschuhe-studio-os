import 'server-only';
import type { DayLot, DayShift, ShiftPlan, ShiftPlanDryBox, ShiftPlanOrder, ShiftPlanWorker } from '@/day-summary/contract';
import { berlinDate, berlinDayBounds } from '@/shifts/berlin-calendar';
import { many, one, type Sqlite } from '../customer-workspace/customer-repository';
import { readDryingPlaces } from '../processing/drying-state';
import { eligible } from '../processing/leaves';
import { workerTimeline, type PlanBooking } from './shift-timeline';

const minute = 60_000;
const hour = 60 * minute;

export interface PlanLot {
  itemId: string;
  position: number;
  root: string;
  part: number;
  owner: string | null;
  drying: boolean;
  lot: DayLot;
}

interface ServiceClock {
  leafId: string;
  redo: number;
  minutes: number | null;
  kind: 'start' | 'resume' | 'pause' | 'finish' | null;
  spent: number;
}

/** Use only the accepted draft and its service lines. The express surcharge is not a task. */
function readServiceClocks(db: Sqlite, leaves: PlanLot[], now: number) {
  const requested = leaves.filter(l => l.lot.stage === 'working' || l.lot.stage === 'rework')
    .map(l => [l.lot.id, l.root, l.part, l.itemId, l.lot.unit]);
  const rows = many<ServiceClock>(db, `
    WITH leaves AS (
      SELECT value->>0 leafId,value->>1 root,value->>2 part,value->>3 itemId,value->>4 unit FROM json_each(?)
    )
    SELECT leaf.leafId,n.minutes,last.kind,
      EXISTS(SELECT 1 FROM json_each(q.results) result JOIN json_each(q.selected) picked
        ON picked.value=result.value->>'$.id' WHERE q.kind='qc-return' AND picked.value=l.id
        AND (result.value->>'$.v')=last.version) redo,
      coalesce((SELECT sum(t.credit_ms) FROM treatment_events t WHERE t.root_id=leaf.root AND t.part=leaf.part
        AND t.line_id=l.id AND t.attempt=last.attempt),0)
      + CASE WHEN last.kind IN ('start','resume') THEN max(0,?-last.occurred_at) ELSE 0 END spent
    FROM leaves leaf JOIN order_items item ON item.id=leaf.itemId
    JOIN commercial_acceptances a ON a.order_id=item.order_id
    JOIN commercial_lines l ON l.draft_id=a.draft_id AND l.order_item_id=item.id
    LEFT JOIN express_norms n ON n.service_id=l.service_id AND n.unit=leaf.unit
    LEFT JOIN quality_events q ON q.root_id=leaf.root AND q.part=leaf.part
      AND q.version=(SELECT max(v.version) FROM quality_events v WHERE v.root_id=leaf.root AND v.part=leaf.part)
    LEFT JOIN treatment_events last ON last.root_id=leaf.root AND last.part=leaf.part AND last.line_id=l.id
      AND last.version=(SELECT max(v.version) FROM treatment_events v
        WHERE v.root_id=leaf.root AND v.part=leaf.part AND v.line_id=l.id)
    WHERE l.id IS NOT json_extract(a.snapshot_json,'$.expressFees."'||l.order_item_id||'"')`, JSON.stringify(requested), now);
  return groupBy(rows, row => row.leafId);
}

function workLeft(leaf: PlanLot, clocks: ServiceClock[], bookedPerUnit: number | null): number | null {
  if (leaf.lot.stage === 'review' || leaf.lot.stage === 'ready') return 0;
  // There is no separate norm for a quality return. Never re-use the original duration as a repair estimate.
  if (!clocks.length) return null;
  if (leaf.lot.stage === 'rework') return clocks.every(c => c.kind === 'finish' && !c.redo) ? 0 : null;
  if (bookedPerUnit !== null && clocks.every(c => c.kind !== 'finish')) {
    const elapsed = clocks.reduce((sum, c) => sum + c.spent, 0) / minute;
    const left = bookedPerUnit * leaf.lot.quantity - elapsed;
    return left > 0 ? left : null;
  }
  if (clocks.every(c => c.kind === 'finish')) return 0;
  // F48 freezes the whole bundle, not separate historical service norms. Once one
  // line finishes, a changed/missing breakdown cannot establish a remaining estimate.
  if (bookedPerUnit !== null && (clocks.some(c => c.minutes === null) ||
      clocks.reduce((n, c) => n + (c.minutes ?? 0), 0) !== bookedPerUnit)) return null;
  let remaining = 0;
  for (const c of clocks) {
    if (c.kind === 'finish') continue;
    const minutes = c.minutes;
    if (minutes === null) return null;
    const rest = minutes * minute * leaf.lot.quantity - c.spent;
    if (rest <= 0) return null; // A running/paused operation can outlast its norm.
    remaining += rest / minute;
  }
  return remaining;
}

function groupBy<T>(values: T[], key: (v: T) => string) {
  const result = new Map<string, T[]>();
  for (const value of values) {
    const id = key(value);
    const existing = result.get(id);
    if (existing) existing.push(value);
    else result.set(id, [value]);
  }
  return result;
}

function readDryBox(db: Sqlite): ShiftPlanDryBox | null {
  // Older installations could already have a studio-created place by this name before F25.
  const box = readDryingPlaces(db).find(p => p.name.toLowerCase() === 'bieffe dry box');
  if (!box) return null;
  const load = box.busy ? one<{ number: string }>(db, `
    SELECT o.display_number number FROM drying_sessions s JOIN work_lots l ON l.id=s.root_id
    JOIN orders o ON o.id=l.order_id WHERE s.place_id=? AND s.ended IS NULL`, box.id) : null;
  const free = Math.max(0, box.capacity - box.loaded);
  return { name: box.name, capacity: box.capacity, occupied: box.loaded, free,
    bookable: box.busy || box.outOfOrder ? 0 : free, outOfOrder: box.outOfOrder, orderNumber: load?.number ?? null };
}

function assess(leaves: PlanLot[], needed: number | null, reserved: number | null, today: string): Pick<ShiftPlanOrder, 'risk' | 'reason'> {
  const { dueDate } = leaves[0]!.lot;
  if (dueDate && dueDate < today) return { risk: 'overdue', reason: 'overdue' };
  if (leaves.some(l => l.lot.hold)) return { risk: dueDate === today ? 'atRisk' : 'unknown', reason: 'hold' };
  if (needed !== null && reserved !== null && needed > reserved) return { risk: 'atRisk', reason: 'shortfall' };
  if (leaves.some(l => l.drying)) return { risk: 'unknown', reason: 'drying' };
  if (leaves.some(l => l.lot.stage === 'intake')) return { risk: 'unknown', reason: 'intake' };
  if (leaves.every(l => l.lot.stage === 'review') || needed === 0) return { risk: 'unknown', reason: 'review' };
  if (needed === null) return { risk: 'unknown', reason: 'noEstimate' };
  if (reserved === null) return { risk: 'unknown', reason: 'noReservation' };
  return { risk: 'scheduled', reason: 'covered' };
}

/** Reservations for two workers can run in parallel only on independent physical lots.
 * Also cap each worker's contribution at one minute per minute of wall-clock time. */
type PendingLeaf = { owner: string | null; need: number | null };

function reservedTime(bookings: PlanBooking[], allowed: Set<string>, now: number, dueDate: string, leaves: PendingLeaf[]) {
  if (!bookings.length) return null;
  const intervals = bookings.filter(b => allowed.has(b.worker) && b.end > now && berlinDate(b.end - 1) <= dueDate);
  const edges = new Set<number>();
  for (const b of intervals) {
    edges.add(Math.max(now, b.start));
    edges.add(b.end);
  }
  const times = [...edges].sort((a, b) => a - b);
  const unassigned = leaves.filter(l => l.owner === null).length;
  const owners = new Set(leaves.map(l => l.owner));
  const accessible = leaves.map(() => 0);
  let ms = 0;
  for (let i = 0; i + 1 < times.length; i++) {
    const start = times[i]!, end = times[i + 1]!;
    const workers = new Set(intervals.filter(b => b.start <= start && b.end >= end).map(b => b.worker));
    for (const [index, leaf] of leaves.entries()) {
      if (leaf.owner === null ? workers.size > 0 : workers.has(leaf.owner)) accessible[index]! += end - start;
    }
    const assignedWorkers = [...workers].filter(id => owners.has(id)).length;
    ms += (end - start) * Math.min(workers.size, assignedWorkers + unassigned);
  }
  // Each item has one root, optionally split into exactly two leaves. Minutes one owner
  // cannot use on their short lot cannot cover their colleague's longer assigned lot.
  if (leaves.length === 2) {
    for (const [index, leaf] of leaves.entries()) {
      if (leaf.need !== null) ms = Math.min(ms, leaf.need * minute + accessible[1 - index]!);
    }
  }
  return ms / minute;
}

function projectPosition(clocksByLot: Map<string, ServiceClock[]>, leaves: PlanLot[], bookings: PlanBooking[], workers: ShiftPlanWorker[],
    currentReservations: Map<string, PlanBooking[]>, allowed: Set<string>, today: string, now: number): ShiftPlanOrder {
  const first = leaves[0]!;
  const { orderId, orderNumber, dueDate } = first.lot;
  const bookedUnits = bookings.reduce((n, b) => n + b.units, 0);
  const bookedPerUnit = bookedUnits ? bookings.reduce((n, b) => n + b.end - b.start, 0) / minute / bookedUnits : null;
  const actionable: PlanLot[] = [];
  const remaining: PendingLeaf[] = [];
  let need: number | null = 0;
  for (const leaf of leaves) {
    const clocks = clocksByLot.get(leaf.lot.id) ?? [];
    const rest = workLeft(leaf, clocks, bookedPerUnit);
    need = need === null || rest === null ? null : need + rest;
    if ((leaf.lot.stage === 'working' || leaf.lot.stage === 'rework') && rest !== 0) {
      remaining.push({ owner: leaf.owner, need: rest });
      if (!leaf.drying && !leaf.lot.hold) actionable.push(leaf);
    }
  }
  const reserved = dueDate ? reservedTime(bookings, allowed, now, dueDate, remaining) : null;
  const candidateIds = workers.filter(w =>
    (w.status === 'available' || w.status === 'reserved') &&
    !(currentReservations.get(w.id) ?? []).some(b => b.itemId !== first.itemId) &&
    actionable.some(l => l.owner === null || l.owner === w.id)).map(w => w.id);
  const neededMinutes = need === null ? null : Math.ceil(need);
  const bookedMinutes = reserved === null ? null : Math.floor(reserved);
  return { itemId: first.itemId, position: first.position, orderId, orderNumber, dueDate,
    ...assess(leaves, neededMinutes, bookedMinutes, today), neededMinutes, bookedMinutes, candidateIds };
}

export function readShiftPlan(db: Sqlite, lots: PlanLot[], shifts: DayShift[], today: string, now: number): ShiftPlan {
  const [dayStart, dayEnd] = berlinDayBounds(today);
  const outstanding = groupBy(lots.filter(l => l.lot.stage !== 'ready'), l => l.itemId);
  const allowed = new Set(many<{ id: string }>(db, 'SELECT a.id' + eligible).map(a => a.id));
  const bookings = many<PlanBooking>(db, `
    SELECT b.item_id itemId,o.display_number orderNumber,w.worker_id worker,b.starts start,b.ends end,b.units
    FROM express_bookings b JOIN express_windows w ON w.id=b.window_id
    JOIN order_items i ON i.id=b.item_id JOIN orders o ON o.id=i.order_id
    WHERE (b.starts<? AND b.ends>?) OR b.item_id IN (SELECT value FROM json_each(?))
    ORDER BY b.starts,b.ends,w.worker_id`, dayEnd, dayStart, JSON.stringify([...outstanding.keys()]));
  const byWorker = groupBy(bookings.filter(b => b.start < dayEnd && b.end > dayStart), b => b.worker);
  const byItem = groupBy(bookings, b => b.itemId);
  const reservedNow = groupBy(bookings.filter(b => b.start <= now && b.end > now), b => b.worker);
  const workers = shifts.filter(s => s.start <= now && allowed.has(s.id)).map(s =>
    workerTimeline(db, s, byWorker.get(s.id) ?? [], dayStart, dayEnd, now));
  const clocksByLot = readServiceClocks(db, lots, now);
  const orders = [...outstanding].map(([id, leaves]) => projectPosition(clocksByLot, leaves, byItem.get(id) ?? [], workers, reservedNow, allowed, today, now));
  const rank = { overdue: 0, atRisk: 1, scheduled: 3, unknown: 2 };
  orders.sort((a, b) => rank[a.risk] - rank[b.risk] || (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999') ||
    a.orderNumber.localeCompare(b.orderNumber) || a.position - b.position);
  let earliest = now, latest = now;
  for (const w of workers) for (const s of w.spans) {
    earliest = Math.min(earliest, s.start);
    latest = Math.max(latest, s.end);
  }
  return {
    from: Math.max(dayStart, Math.floor(earliest / hour) * hour),
    until: Math.min(dayEnd, Math.floor(latest / hour + 1) * hour),
    workers, orders, dryBox: readDryBox(db),
  };
}
