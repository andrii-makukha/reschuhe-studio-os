import 'server-only';
import type { DayShift, ShiftPlanSpan, ShiftPlanWorker } from '@/day-summary/contract';
import { many, type Sqlite } from '../customer-workspace/customer-repository';
import { generalHead } from '../shifts/general-work';

export interface PlanBooking {
  itemId: string;
  orderNumber: string;
  worker: string;
  start: number;
  end: number;
  units: number;
}

type Interval = { start: number; end: number; itemId: string | null; orderNumber: string | null };

/** Only corrected attendance and actual service/general intervals go to the left of the live marker.
 * Reservations are a separate layer and may overlap actual activity. */
export function workerTimeline(db: Sqlite, shift: DayShift, bookings: PlanBooking[], from: number, until: number, now: number): ShiftPlanWorker {
  const start = Math.max(from, shift.start);
  const attendance = many<{ action: string; start: number; end: number }>(db, `
    SELECT action, at start, lead(at,1,?) OVER (ORDER BY version,position) end
    FROM effective_shift_marks WHERE employee_id=? AND at>=? AND at<=? ORDER BY version,position`,
    now, shift.id, shift.start, now);
  const spans: ShiftPlanSpan[] = [];
  for (const mark of attendance) {
    if (mark.action === 'end' || mark.end <= start || mark.end <= mark.start) continue;
    spans.push({ start: Math.max(start, mark.start), end: mark.end, kind: mark.action === 'break' ? 'break' : 'shift', itemId: null, orderNumber: null });
  }
  const work = many<Interval>(db, `
    SELECT t.occurred_at start,coalesce(n.occurred_at,?) end,l.order_item_id itemId,o.display_number orderNumber
    FROM treatment_events t JOIN work_lots l ON l.id=t.root_id JOIN orders o ON o.id=l.order_id
    LEFT JOIN treatment_events n ON n.root_id=t.root_id AND n.part=t.part AND n.line_id=t.line_id AND n.version=t.version+1
    WHERE t.worker_id=? AND t.kind IN ('start','resume') AND t.occurred_at<? AND coalesce(n.occurred_at,?)>?`,
    now, shift.id, now, now, start);
  const general = many<Interval>(db, `
    SELECT start,coalesce(end,?) end,NULL itemId,NULL orderNumber FROM general_work_intervals
    WHERE employee_id=? AND start<? AND coalesce(end,?)>?`, now, shift.id, now, now, start);
  const working = spans.filter(s => s.kind === 'shift');
  function addActivity(rows: Interval[], kind: 'work' | 'general') {
    for (const row of rows) for (const attendance of working) {
      const clippedStart = Math.max(row.start, attendance.start);
      const clippedEnd = Math.min(row.end, attendance.end);
      if (clippedEnd > clippedStart) spans.push({ kind, start: clippedStart, end: clippedEnd, itemId: row.itemId, orderNumber: row.orderNumber });
    }
  }
  addActivity(work, 'work');
  addActivity(general, 'general');
  for (const booking of bookings) {
    if (booking.start >= until || booking.end <= from) continue;
    spans.push({ kind: 'booking', start: Math.max(from, booking.start), end: Math.min(until, booking.end), itemId: booking.itemId, orderNumber: booking.orderNumber });
  }
  const reserved = bookings.some(b => b.start <= now && b.end > now);
  const status = shift.state === 'onBreak' ? 'onBreak' : shift.activeOrder ? 'order' :
    generalHead(db, shift.id).category !== null ? 'general' : reserved ? 'reserved' : 'available';
  return { id: shift.id, name: shift.name, status, spans: spans.sort((a, b) => a.start - b.start || a.end - b.end) };
}
