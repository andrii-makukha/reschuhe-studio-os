import 'server-only';
import type { DirectOrderCost } from '@/costing/contract';
import type { BillingLine } from '@/invoice-archive/contract';
import type { MarginAmounts, MarginChannel, MarginOrder, MarginWeek, ServiceMargin, ServiceMarginReport } from '@/reports/service-margin-contract';
import type { AcceptedLine } from '@/service-pricing/pricing-contract';
import { berlinDate, berlinDayBounds } from '@/shifts/berlin-calendar';
import type { Sqlite } from '../customer-workspace/customer-repository';
import { leafSource } from '../processing/leaves';
import { fail, keys, type Input } from '../processing/lot-request';

const day = 86_400_000;
const shiftDate = (iso: string, days: number) => new Date(Date.parse(iso + 'T00:00:00Z') + days * day).toISOString().slice(0, 10);

function monday(value: unknown, latest: string) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < '2000-01-03' || value > latest) return fail('INVALID_INPUT');
  const date = new Date(value + 'T00:00:00Z');
  if (date.getUTCDay() !== 1 || date.toISOString().slice(0, 10) !== value) return fail('INVALID_INPUT');
  return value;
}

interface ClosedOrder {
  orderId: string;
  orderNumber: string;
  closedAt: number;
  accepted: string;
  corrected: string | null;
  costs: string | null;
}

function closedOrders(db: Sqlite, a: MarginWeek, b: MarginWeek, channel: MarginChannel): ClosedOrder[] {
  // Before F28 the final handover did not create a cost snapshot. Retain those orders with unknown costs.
  const range = (field: string) => `((${field}>=@a AND ${field}<@aEnd) OR (${field}>=@b AND ${field}<@bEnd))`;
  return db.prepare<{
    a: number; aEnd: number; b: number; bEnd: number; channel: string;
  }, ClosedOrder>(`WITH legacy_candidates AS (
    SELECT DISTINCT w.order_id FROM pickup_handovers h JOIN pickup_tags t ON t.id=h.tag_id
    JOIN work_lots w ON w.id=t.root_id WHERE ${range('h.occurred_at')}
      AND NOT EXISTS (SELECT 1 FROM closed_order_costs c WHERE c.order_id=w.order_id)
  ), closed(order_id,closed_at,costs) AS (
    SELECT order_id,closed_at,snapshot FROM closed_order_costs WHERE ${range('closed_at')}
    UNION ALL
    SELECT o.id,max(handover.occurred_at),NULL ${leafSource} AND o.id IN (SELECT order_id FROM legacy_candidates)
    GROUP BY o.id HAVING count(*)=count(handover.id) AND ${range('max(handover.occurred_at)')}
  )
  SELECT c.order_id orderId,o.display_number orderNumber,c.closed_at closedAt,c.costs,
    json_extract(a.snapshot_json,'$.lines') accepted,(
      SELECT json_extract(rev.snapshot,'$.billing.lines') FROM invoice_corrections rev
      JOIN reception_documents d ON d.id=rev.invoice_id WHERE d.order_id=o.id AND d.kind='invoice'
      ORDER BY rev.revision DESC LIMIT 1
    ) corrected
  FROM closed c JOIN orders o ON o.id=c.order_id JOIN commercial_acceptances a ON a.order_id=o.id
  WHERE (@channel='all' OR o.kind=@channel) ORDER BY c.closed_at,o.display_number`).all({
    a: berlinDayBounds(a.from)[0], aEnd: berlinDayBounds(a.through)[1],
    b: berlinDayBounds(b.from)[0], bEnd: berlinDayBounds(b.through)[1],
    channel: channel === 'private' ? 'B2C' : channel === 'club' ? 'B2B' : 'all',
  });
}

const empty = (): MarginAmounts => ({
  orderCount: 0, incompleteOrders: 0, netCents: 0, initialCents: 0,
  reworkLaborCents: 0, reworkMaterialCents: 0, marginCents: null, rate: null,
});

function integer(n: number) {
  if (!Number.isSafeInteger(n)) throw Error('MARGIN_OUT_OF_RANGE');
  return n;
}
function add(a: number | null, b: number | null) {
  return a === null || b === null ? null : integer(a + b);
}
function include(target: MarginAmounts, source: Pick<MarginAmounts, 'netCents'|'initialCents'|'reworkLaborCents'|'reworkMaterialCents'>) {
  target.netCents = integer(target.netCents + source.netCents);
  target.initialCents = add(target.initialCents, source.initialCents);
  target.reworkLaborCents = add(target.reworkLaborCents, source.reworkLaborCents);
  target.reworkMaterialCents = add(target.reworkMaterialCents, source.reworkMaterialCents);
}
function finalize(row: MarginAmounts) {
  if (!row.orderCount || row.incompleteOrders || row.initialCents === null || row.reworkLaborCents === null || row.reworkMaterialCents === null) return;
  row.marginCents = integer(row.netCents - row.initialCents - row.reworkLaborCents - row.reworkMaterialCents);
  row.rate = row.netCents ? row.marginCents / row.netCents : null;
}

export function readServiceMargins(db: Sqlite, input: Input, now = Date.now()): ServiceMarginReport {
  keys(input, ['action', 'week', 'previousWeek', 'channel']);
  const channel = input.channel === undefined ? 'all' : input.channel;
  if (input.action !== 'compare' || (channel !== 'all' && channel !== 'private' && channel !== 'club')) return fail('INVALID_INPUT');
  const today = berlinDate(now);
  const weekday = new Date(today + 'T00:00:00Z').getUTCDay();
  const latestWeek = shiftDate(today, -((weekday + 6) % 7) - 7);
  const current = monday(input.week === undefined ? latestWeek : input.week, latestWeek);
  const previous = monday(input.previousWeek === undefined ? shiftDate(current, -7) : input.previousWeek, shiftDate(current, -7));
  const previousWeek = {from: previous, through: shiftDate(previous, 6)};
  const currentWeek = {from: current, through: shiftDate(current, 6)};
  const currentStart = berlinDayBounds(current)[0];
  const report: ServiceMarginReport = {previousWeek, currentWeek, latestWeek, channel, previous: empty(), current: empty(), services: []};
  const services = new Map<string, ServiceMargin>();

  for (const record of closedOrders(db, previousWeek, currentWeek, channel)) {
    const { orderId, orderNumber, closedAt } = record;
    const period = closedAt < currentStart ? 'previous' : 'current';
    const accepted: AcceptedLine[] = JSON.parse(record.accepted);
    const corrected: BillingLine[] | null = record.corrected ? JSON.parse(record.corrected) : null;
    const billing = new Map(corrected?.map(l => [l.id, l.netCents]));
    // Both versions of the F28 snapshot contain the original direct costs.
    const cost: DirectOrderCost | null = record.costs ? JSON.parse(record.costs) : null;
    const original = new Map(cost?.lines.filter(l => !l.rework).map(l => [l.lineId, l]));
    const rework = new Map(cost?.lines.filter(l => l.rework).map(l => [l.lineId, l]));
    const perService = new Map<string, MarginOrder>();
    for (const line of accepted) {
      let service = services.get(line.serviceId);
      if (!service) {
        service = {serviceId: line.serviceId, nameDe: line.nameDe, nameRu: line.nameRu, previous: empty(), current: empty(), orders: []};
        services.set(line.serviceId, service);
      }
      service.nameDe = line.nameDe;
      service.nameRu = line.nameRu;
      let order = perService.get(line.serviceId);
      if (!order) {
        order = {...empty(), orderCount: 1, orderId, orderNumber, closedAt, period};
        perService.set(line.serviceId, order);
        service.orders.push(order);
      }
      const initial = original.get(line.id), redo = rework.get(line.id);
      const netCents = corrected ? billing.get(line.id) : line.netCents;
      if (netCents === undefined) throw Error('MISSING_BILLING_LINE');
      const amounts = {
        netCents,
        initialCents: initial?.totalCents ?? null,
        reworkLaborCents: redo ? redo.laborCents : initial ? 0 : null,
        reworkMaterialCents: redo ? redo.materialCents : initial ? 0 : null,
      };
      include(order, amounts);
      if (!cost || cost.unattributedVolume > 0 || amounts.initialCents === null || amounts.reworkLaborCents === null || amounts.reworkMaterialCents === null) order.incompleteOrders = 1;
    }
    const total = report[period];
    total.orderCount++;
    let incomplete = false;
    for (const [serviceId, order] of perService) {
      finalize(order);
      const week = services.get(serviceId)![period];
      include(week, order);
      include(total, order);
      week.orderCount++;
      week.incompleteOrders += order.incompleteOrders;
      if (order.incompleteOrders) incomplete = true;
    }
    if (incomplete) total.incompleteOrders++;
  }
  for (const service of services.values()) {
    finalize(service.previous);
    finalize(service.current);
    service.orders.reverse();
  }
  finalize(report.previous);
  finalize(report.current);
  report.services = [...services.values()].sort((a, b) => a.nameDe.localeCompare(b.nameDe, 'de') || a.serviceId.localeCompare(b.serviceId));
  return report;
}
