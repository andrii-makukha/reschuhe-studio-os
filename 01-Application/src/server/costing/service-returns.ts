import 'server-only';
import type { MarginReturn, MarginReturns } from '@/reports/service-margin-contract';
import { many, one, type Sqlite } from '../customer-workspace/customer-repository';
import { fail, keys, type Input } from '../processing/lot-request';
import { documentId } from '../reception-documents/document-access';
import { lastHandover } from './order-cost';

export function readServiceReturns(db: Sqlite, input: Input): MarginReturns {
  keys(input, ['action', 'orderId', 'serviceId']);
  const order = documentId(input.orderId), service = documentId(input.serviceId);
  const line = one(db, `SELECT 1 FROM commercial_acceptances a JOIN commercial_lines l ON l.draft_id=a.draft_id
    WHERE a.order_id=? AND l.service_id=?`, order, service);
  if (!line || lastHandover(db, order) === null) return fail('NOT_AVAILABLE');
  // The returned QC result pins the previous attempt. Its replacement must be the next attempt on this exact line and lot.
  const rows = many<Omit<MarginReturn, 'work'|'materials'> & { work: string; materials: string }>(db, `
    SELECT q.root_id || '.' || q.part || '.' || q.version || '.' || l.id id, q.occurred_at occurredAt,
      i.position, q.part, q.reason, q.instruction,
      (SELECT json_group_array(json_object('startedAt',s.occurred_at,'endedAt',t.occurred_at,'workMs',t.credit_ms)
           ORDER BY t.version)
        FROM treatment_events t JOIN treatment_events s ON s.root_id=t.root_id AND s.part=t.part
          AND s.line_id=t.line_id AND s.version=t.version-1
        WHERE t.root_id=q.root_id AND t.part=q.part AND t.line_id=l.id
          AND t.attempt=(r.value->>'$.attempt')+1 AND t.kind IN ('pause','finish')) work,
      (SELECT json_group_array(json_object('nameDe',coalesce(p.title_de,m.name),'nameRu',coalesce(p.title_ru,m.name),
          'at',u.at,'hundredthsMl',-u.delta) ORDER BY u.at,u.id)
        FROM stock_service_uses su JOIN stock_movements u ON u.id=su.movement_id
          JOIN stock_materials m ON m.id=u.material_id LEFT JOIN stock_profiles p ON p.code=m.product_code
        WHERE u.root_id=q.root_id AND u.part=q.part AND su.line_id=l.id AND su.quality_version=q.version) materials
    FROM work_lots w JOIN quality_events q ON q.root_id=w.id AND q.kind='qc-return'
      JOIN json_each(q.selected) pick JOIN commercial_lines l ON l.id=pick.value
      JOIN order_items i ON i.id=l.order_item_id JOIN json_each(q.results) r ON r.value->>'$.id'=l.id
    WHERE w.order_id=? AND l.service_id=? ORDER BY q.occurred_at DESC,i.position,q.part,q.version DESC`, order, service);
  return { returns: rows.map(row => ({...row, work: JSON.parse(row.work), materials: JSON.parse(row.materials)})) };
}
