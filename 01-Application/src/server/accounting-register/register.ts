import 'server-only';
import { createHash } from 'node:crypto';
import { REGISTER_CHANNELS, type AccountingRegister, type RegisterAmounts, type RegisterChannel, type RegisterPeriod, type RegisterRow } from '@/accounting-register/contract';
import { berlinDayBounds } from '@/shifts/berlin-calendar';
import type { Sqlite } from '../customer-workspace/customer-repository';
import { fail } from '../processing/lot-request';

type LedgerEntry = Omit<RegisterRow, 'printed' | 'effect'> & {
  net: number; gross: number; previousNet: number; previousGross: number;
};

function amounts(net: number, gross: number): RegisterAmounts {
  return { net, vat: gross - net, gross };
}

function addCents(current: number, change: number) {
  const result = current + change;
  if (!Number.isSafeInteger(result)) throw new RangeError('Register total exceeds exact currency range');
  return result;
}

export function periodBounds(from: unknown, until: unknown) {
  if (typeof from !== 'string' || typeof until !== 'string' || from > until) return fail('INVALID_INPUT');
  try {
    return { from, until, start: berlinDayBounds(from)[0], end: berlinDayBounds(until)[1] };
  } catch { return fail('INVALID_INPUT'); }
}

export function readRegister(db: Sqlite, period: RegisterPeriod & { start: number; end: number }, channels: readonly RegisterChannel[] = REGISTER_CHANNELS): AccountingRegister {
  // A correction may point to a version issued before the selected period.
  const entries = db.prepare<{ start: number; end: number; channels: string }, LedgerEntry>(`
    WITH ledger AS (SELECT d.id, d.kind, d.number, d.order_id orderId, d.issued_at issuedAt, d.locale,
      json_extract(d.snapshot,'$.orderNumber') orderNumber, json_extract(d.snapshot,'$.payer') payer,
      CASE WHEN d.kind='invoice' THEN d.id END invoiceId, json_extract(d.snapshot,'$.invoiceNumber') invoiceNumber,
      NULL previousNumber, json_extract(d.snapshot,'$.netCents') net, json_extract(d.snapshot,'$.grossCents') gross,
      0 previousNet, 0 previousGross, d.amount_cents received, json_extract(d.snapshot,'$.source') source,
      d.paid_cents paidAtIssue, 0 revision, o.kind customerKind
    FROM reception_documents d JOIN orders o ON o.id=d.order_id
    WHERE d.issued_at >= @start AND d.issued_at < @end AND o.kind IN (SELECT value FROM json_each(@channels))
    UNION ALL
    SELECT c.id, 'correction', c.number, d.order_id, c.issued_at, c.locale,
      json_extract(d.snapshot,'$.orderNumber'), json_extract(c.snapshot,'$.billing.payer'),
      d.id, d.number, coalesce(p.number,d.number),
      json_extract(c.snapshot,'$.billing.netCents'), json_extract(c.snapshot,'$.billing.grossCents'),
      coalesce(json_extract(p.snapshot,'$.billing.netCents'),json_extract(d.snapshot,'$.netCents')),
      coalesce(json_extract(p.snapshot,'$.billing.grossCents'),json_extract(d.snapshot,'$.grossCents')), 0, NULL,
      json_extract(c.snapshot,'$.paidCents'), c.revision, o.kind
    FROM invoice_corrections c JOIN reception_documents d ON d.id=c.invoice_id
      LEFT JOIN invoice_corrections p ON p.id=c.previous_id JOIN orders o ON o.id=d.order_id
    WHERE c.issued_at >= @start AND c.issued_at < @end AND o.kind IN (SELECT value FROM json_each(@channels)))
    SELECT id, kind, number, orderId, issuedAt, locale, orderNumber, payer, invoiceId, invoiceNumber,
      previousNumber, net, gross, previousNet, previousGross, received, source, customerKind FROM ledger
    ORDER BY issuedAt, orderNumber, paidAtIssue, revision, number
  `).all({ start: period.start, end: period.end, channels: JSON.stringify(channels) });

  const totals = { net: 0, vat: 0, gross: 0, received: 0 };
  const digest = createHash('sha256').update(period.from + '/' + period.until + '/' + channels.join(','));
  const rows = entries.map(({ net, gross, previousNet, previousGross, ...entry }): RegisterRow => {
    const effect = entry.kind === 'confirmation' ? amounts(0, 0) : amounts(net - previousNet, gross - previousGross);
    totals.net = addCents(totals.net, effect.net);
    totals.vat = addCents(totals.vat, effect.vat);
    totals.gross = addCents(totals.gross, effect.gross);
    totals.received = addCents(totals.received, entry.received);
    // Each issued document and its snapshot are immutable.
    digest.update('/' + entry.kind + '/' + entry.id);
    return { ...entry, printed: amounts(net, gross), effect };
  });
  return { from: period.from, until: period.until, channels: [...channels], rows, totals, version: digest.digest('hex') };
}
