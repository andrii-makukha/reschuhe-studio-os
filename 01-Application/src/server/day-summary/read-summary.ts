import 'server-only';

import { DEVELOPMENT_ACCESS_POLICY } from '@/server/staff-access/staff-access-service';
import type { DayLot, DayShift, DaySignInPause, DaySummary } from '@/day-summary/contract';
import type { OrderUnit } from '@/order-workspace/order-contract';
import { berlinDate, berlinDayBounds } from '@/shifts/berlin-calendar';
import { many, one, type Sqlite } from '../customer-workspace/customer-repository';
import { leafId, physicalLeafSource, quantity } from '../processing/leaves';
import { openTreatmentPredicate } from '../processing/treatment-schema';
import { readShiftPlan, type PlanLot } from './shift-plan';
import { teamNow } from '../shifts/ledger';

type LotRow = Omit<DayLot, 'overdue' | 'services' | 'hold'> & {
  planItem: string; planRoot: string; planPart: number; planPosition: number; planOwner: string | null; planDrying: number;
  selectedServices: string;
  holdKind: 'stopped' | 'await-client' | 'release' | null;
  holdNote: string | null;
};

function readLots(db: Sqlite, today: string): PlanLot[] {
  // Use the same split/assignment/physical handover records as the operational queue.
  // The latest return stays visible during its recheck and disappears when QC passes.
  const rows = many<LotRow>(db, `
    WITH outstanding AS (
      SELECT ${leafId} id, w.id root, slot.part, o.id orderId, o.display_number orderNumber,
        o.lifecycle, i.id itemId, i.position, owner.id ownerId, i.category, w.unit, ${quantity} quantity, owner.display_name assignee,
        coalesce((SELECT b.promised_day FROM express_bookings b WHERE b.item_id=i.id LIMIT 1), i.due_date) dueDate
      ${physicalLeafSource} AND o.lifecycle IN ('Registered','Accepted') AND handover.id IS NULL
    )
    SELECT l.id, l.orderId, l.orderNumber, l.category, l.unit, l.quantity, l.assignee, l.dueDate,
      l.itemId planItem, l.root planRoot, l.part planPart, l.position planPosition, l.ownerId planOwner,
      EXISTS(SELECT 1 FROM drying_sessions d WHERE d.root_id=l.root AND d.part=l.part AND d.ended IS NULL) planDrying,
      CASE WHEN l.lifecycle='Registered' THEN 'intake' WHEN q.kind='qc-pass' THEN 'ready'
        WHEN q.kind='qc-submit' THEN 'review' WHEN q.kind='qc-return' THEN 'rework' ELSE 'working' END stage,
      redo.reason, redo.instruction, h.kind holdKind, h.note holdNote,
      (SELECT json_group_array(json_object('nameDe',r.name_de,'nameRu',r.name_ru) ORDER BY picked.key)
        FROM json_each(redo.selected) picked
        JOIN commercial_lines line ON line.id=picked.value AND line.order_id=l.orderId
        JOIN service_catalog_revisions r ON r.service_id=line.service_id AND r.version=line.service_version
      ) selectedServices
    FROM outstanding l
    LEFT JOIN quality_events q ON q.root_id=l.root AND q.part=l.part AND q.version=(
      SELECT max(latest.version) FROM quality_events latest WHERE latest.root_id=l.root AND latest.part=l.part
    )
    LEFT JOIN quality_events redo ON redo.root_id=l.root AND redo.part=l.part AND redo.kind='qc-return'
      AND redo.version=CASE q.kind WHEN 'qc-return' THEN q.version WHEN 'qc-submit' THEN q.version-1 END
    LEFT JOIN work_reviews h ON h.id=(
      SELECT max(review.id) FROM work_reviews review WHERE review.root_id=l.root AND review.part=l.part
    )
    ORDER BY l.dueDate IS NULL, l.dueDate, l.orderNumber, l.root, l.part`);
  return rows.map(({ selectedServices, holdKind, holdNote, planItem, planRoot, planPart, planPosition, planOwner, planDrying, ...lot }) => ({
    itemId: planItem, root: planRoot, part: planPart, position: planPosition, owner: planOwner, drying: !!planDrying,
    lot: {
      ...lot,
      overdue: lot.stage !== 'ready' && lot.dueDate !== null && lot.dueDate < today,
      services: JSON.parse(selectedServices) as DayLot['services'],
      hold: holdKind && holdKind !== 'release' && holdNote ? { kind: holdKind, note: holdNote } : null,
    },
  }));
}

function readOpenShifts(db: Sqlite): DayShift[] {
  const open = teamNow(db);
  if (!open.length) return [];
  const timers = many<{ employee: string; id: string; number: string }>(db, `
    SELECT t.worker_id employee, o.id, o.display_number number FROM treatment_events t
    JOIN work_lots w ON w.id=t.root_id JOIN orders o ON o.id=w.order_id
    WHERE ${openTreatmentPredicate}`);
  const orders = new Map(timers.map(({ employee, id, number }) => [employee, { id, number }]));
  return open.map(({ id, name, state, start }) => ({ id, name, state, start, activeOrder: orders.get(id) ?? null }));
}

/** Execute inside one authorized, read-only transaction to keep quantities and detail consistent. */
export function readDaySummary(db: Sqlite, now = Date.now()): DaySummary {
  const today = berlinDate(now);
  const [from, dayEnd] = berlinDayBounds(today);
  const until = Math.min(dayEnd, now + 1);
  const issuedToday: Record<OrderUnit, number> = { pair: 0, piece: 0 };
  for (const row of many<{ unit: OrderUnit; quantity: number }>(db, `
    SELECT w.unit, sum(h.quantity) quantity FROM pickup_handovers h
    JOIN pickup_tags t ON t.id=h.tag_id JOIN work_lots w ON w.id=t.root_id
    WHERE h.occurred_at>=? AND h.occurred_at<? GROUP BY w.unit`, from, until)) {
    issuedToday[row.unit] = row.quantity;
  }
  const signals = one<{ pendingCorrections: number; stockDifferencesToday: number }>(db, `
    SELECT (SELECT count(*) FROM shift_corrections r LEFT JOIN shift_correction_decisions d ON d.request_id=r.id WHERE d.request_id IS NULL)
      + (SELECT count(*) FROM shift_amendments r LEFT JOIN shift_amendment_decisions d ON d.request_id=r.id WHERE d.request_id IS NULL) pendingCorrections,
      (SELECT count(*) FROM stock_movements WHERE at>=? AND at<? AND count_reason IS NOT NULL AND delta<>0) stockDifferencesToday`, from, until)!;
  const lots = readLots(db, today);
  const openShifts = readOpenShifts(db);
  const shiftPlan = readShiftPlan(db, lots, openShifts, today, now);
  return { today, observedAt: now, lots: lots.map(row => row.lot), openShifts, issuedToday, ...signals, signInPauses: readSignInPauses(db, now), shiftPlan };
}

/**
 * F78: each pause of the sign-in screen with the names of the profiles that were tried; unknown logins are only counted.
 * The newest pause is "active" while its bucket runs; a clearing by the leadership belongs to the pause before it.
 */
function readSignInPauses(db: Sqlite, now: number): DaySignInPause[] {
  const names = new Map(db.prepare<[], { id: string; name: string }>('SELECT id,display_name name FROM employee_accounts').all().map(row => [row.id, row.name]));
  const since = now - 7 * 24 * 60 * 60_000, pauseMs = DEVELOPMENT_ACCESS_POLICY.screenPauseMs;
  const running = db.prepare<[], { started: number }>("SELECT window_started_at started FROM access_rate_buckets WHERE id='screen:paused'").get();
  const clearings = db.prepare<[number], { at: number; actor: string | null; reason: string }>("SELECT occurred_at at,actor_id actor,reason FROM access_security_events WHERE event='SignInPauseCleared' AND occurred_at>=? ORDER BY occurred_at,id")
    .all(since).flatMap(row => { try { return [{ at: row.at, by: names.get(row.actor ?? '') ?? '—', reason: String((JSON.parse(row.reason) as { reason: unknown }).reason) }]; } catch { return []; } });
  const pauses = db.prepare<[number], { at: number; reason: string }>("SELECT occurred_at at,reason FROM access_security_events WHERE event='SignInPaused' AND occurred_at>=? ORDER BY occurred_at DESC,id LIMIT 20")
    .all(since).flatMap(row => {
      try {
        const pause = JSON.parse(row.reason) as { attempts: number; profiles: string[]; unknown: number };
        return [{ at: row.at, attempts: pause.attempts, profiles: pause.profiles.map(id => names.get(id) ?? '—'), unknown: pause.unknown }];
      } catch { return []; }
    });
  return pauses.map((pause, index) => {
    const next = index === 0 ? Infinity : pauses[index - 1]!.at;
    const cleared = clearings.find(item => item.at >= pause.at && item.at < next) ?? null;
    const active = index === 0 && !cleared && !!running && running.started <= pause.at + 1_000 && now - running.started < pauseMs;
    return { ...pause, active, until: (running && index === 0 ? running.started : pause.at) + pauseMs, cleared };
  });
}
