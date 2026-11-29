import 'server-only';
import type { QualityClaim, QualityReport, QualityReturn, QualityReview, QualityReviewGroup, QualityService, QualitySource } from '@/reports/service-quality-contract';
import { many, one, type Sqlite } from '../customer-workspace/customer-repository';
import { fail, keys, uuid, type Input } from '../processing/lot-request';
import { documentId } from '../reception-documents/document-access';

const serviceCounts = `
  WITH checked AS (
    SELECT DISTINCT q.root_id, q.part, result.value->>'$.id' line_id
    FROM quality_events q JOIN json_each(q.results) result WHERE q.kind IN ('qc-pass', 'qc-return')
  ), returned AS (
    SELECT q.root_id, q.part, pick.value line_id, count(*) events
    FROM quality_events q JOIN json_each(q.selected) pick WHERE q.kind='qc-return'
    GROUP BY q.root_id, q.part, pick.value
  )
  SELECT l.service_id serviceId, r.name_de nameDe, r.name_ru nameRu,
    count(*) checked, count(ret.events) returned, coalesce(sum(ret.events), 0) events
  FROM checked c JOIN commercial_lines l ON l.id=c.line_id
    JOIN service_catalog s ON s.id=l.service_id
    JOIN service_catalog_revisions r ON r.service_id=s.id AND r.version=s.version
    LEFT JOIN returned ret ON ret.root_id=c.root_id AND ret.part=c.part AND ret.line_id=c.line_id
  GROUP BY s.id
  ORDER BY 1.0*count(ret.events)/count(*) DESC, returned DESC, checked DESC, serviceId`;

const returnColumns = `
  q.root_id || '.' || q.part || '.' || q.version || '.' || l.id id,
  o.id orderId, o.display_number orderNumber, q.occurred_at occurredAt, q.reason, q.instruction, q.part,
  l.service_id serviceId, r.name_de nameDe, r.name_ru nameRu`;
const returnTables = `
  FROM quality_events q JOIN work_lots w ON w.id=q.root_id JOIN orders o ON o.id=w.order_id
    JOIN json_each(q.selected) pick JOIN commercial_lines l ON l.id=pick.value
    JOIN service_catalog_revisions r ON r.service_id=l.service_id AND r.version=l.service_version
  WHERE q.kind='qc-return'`;

const claimSelect = `
  SELECT c.code id, o.id orderId, o.display_number orderNumber, c.opened_at occurredAt,
    tag.code tag, c.reason, d.outcome
  FROM aftercare_claims c JOIN pickup_handovers h ON h.id=c.handover_id
    JOIN pickup_tags tag ON tag.id=h.tag_id JOIN work_lots w ON w.id=tag.root_id
    JOIN orders o ON o.id=w.order_id LEFT JOIN aftercare_decisions d ON d.claim_id=c.id`;

// Totals cover the whole ledger. Restrict comment/reason excerpts sent to the dashboard,
// keeping the original accessible by its exact order and identity, irrespective of its age.
const recentLimit = 20;
export function readQualityReport(db: Sqlite, input: Input): QualityReport {
  keys(input, ['action']);
  if (input.action !== 'summary') return fail('INVALID_INPUT');
  const services: QualityService[] = many<Omit<QualityService, 'returns'>>(db, serviceCounts)
    .map(service => ({...service, returns: []}));
  const byService = new Map(services.map(service => [service.serviceId, service]));
  const returns = many<QualityReturn>(db, `
    WITH ranked AS (
      SELECT ${returnColumns}, row_number() OVER (
        PARTITION BY l.service_id ORDER BY q.occurred_at DESC, q.root_id, q.part, q.version DESC, l.id
      ) rank ${returnTables}
    )
    SELECT id, orderId, orderNumber, occurredAt, reason, instruction, part, serviceId, nameDe, nameRu
    FROM ranked WHERE rank<=? ORDER BY serviceId, rank`, recentLimit);
  for (const record of returns) byService.get(record.serviceId)!.returns.push(record);

  const claims = many<QualityClaim>(db, claimSelect + ' ORDER BY c.opened_at DESC, c.id DESC LIMIT ?', recentLimit);
  const claimCount = one<{n: number}>(db, 'SELECT count(*) n FROM aftercare_claims')!.n;
  const reviewGroups = many<QualityReviewGroup>(db, `SELECT theme, sentiment, count(*) count FROM customer_feedback
    GROUP BY theme, sentiment ORDER BY count DESC, theme, sentiment`);
  const reviews = many<QualityReview>(db, `
    WITH ranked AS (
      SELECT f.*, row_number() OVER (PARTITION BY f.theme, f.sentiment ORDER BY f.recorded_at DESC, f.id) rank
      FROM customer_feedback f
    )
    SELECT f.id, f.order_id orderId, o.display_number orderNumber, f.recorded_at occurredAt,
      f.theme, f.sentiment, f.comment, f.service_id serviceId, r.name_de nameDe, r.name_ru nameRu
    FROM ranked f JOIN orders o ON o.id=f.order_id
      LEFT JOIN service_catalog_revisions r ON r.service_id=f.service_id AND r.version=(
        SELECT l.service_version FROM commercial_acceptances a JOIN commercial_lines l ON l.draft_id=a.draft_id
        WHERE a.order_id=f.order_id AND l.service_id=f.service_id LIMIT 1
      )
    WHERE f.rank<=? ORDER BY f.recorded_at DESC, f.id`, recentLimit);
  return {services, claims, claimCount, reviews, reviewGroups, reviewCount: reviewGroups.reduce((n, group) => n + group.count, 0)};
}

export function readQualitySource(db: Sqlite, input: Input): QualitySource {
  keys(input, ['action', 'orderId', 'id']);
  const orderId = documentId(input.orderId);
  const id = input.id;
  if (input.action !== 'source' || typeof id !== 'string' || id.length > 110) return fail('INVALID_INPUT');
  if (/^RK-[0-9]{6,12}$/.test(id)) {
    const record = one<QualityClaim>(db, claimSelect + ' WHERE o.id=? AND c.code=?', orderId, id);
    return record ? {kind: 'claim', record} : fail('NOT_AVAILABLE');
  }
  const [root, part, version, line, ...extra] = id.split('.');
  if (!root || !uuid.test(root) || !line || !uuid.test(line) || extra.length ||
      !part || !/^[012]$/.test(part) || !version || !/^[1-9]\d*$/.test(version) ||
      !Number.isSafeInteger(Number(version))) return fail('INVALID_INPUT');
  const record = one<QualityReturn>(db, 'SELECT ' + returnColumns + returnTables +
    ' AND o.id=? AND q.root_id=? AND q.part=? AND q.version=? AND l.id=?', orderId, root, Number(part), Number(version), line);
  return record ? {kind: 'return', record} : fail('NOT_AVAILABLE');
}
