import 'server-only';
import { feedbackSentiments, feedbackThemes, type FeedbackEntry, type FeedbackService, type FeedbackView } from '@/feedback/contract';
import type { CommercialSnapshot } from '@/service-pricing/pricing-contract';
import type { DataSettings } from '../config/data-settings';
import { many, one, type Sqlite } from '../customer-workspace/customer-repository';
import { fail, keys, type Input } from '../processing/lot-request';
import { documentField, documentId, withDocumentAccess } from '../reception-documents/document-access';

function option<T extends string>(values: readonly T[], value: unknown) {
  return values.find(item => item === value) ?? fail('INVALID_INPUT');
}

function orderScope(db: Sqlite, orderId: string) {
  const row = one<{snapshot: string | null}>(db, `SELECT a.snapshot_json snapshot FROM orders o
    LEFT JOIN commercial_acceptances a ON a.order_id=o.id WHERE o.id=? AND o.lifecycle<>'Draft'`, orderId);
  if (!row) return fail('NOT_AVAILABLE');
  const services = new Map<string, FeedbackService>();
  if (row.snapshot) {
    const snapshot: CommercialSnapshot = JSON.parse(row.snapshot);
    for (const line of snapshot.lines) {
      services.set(line.serviceId, {id: line.serviceId, nameDe: line.nameDe, nameRu: line.nameRu});
    }
  }
  return services;
}
const columns = 'id,service_id serviceId,theme,sentiment,comment,recorded_at recordedAt';

function readView(db: Sqlite, orderId: string, input: Input): FeedbackView {
  keys(input, ['action','orderId','sourceId','before']);
  const services = Array.from(orderScope(db, orderId).values());
  const find = (value: unknown) => one<FeedbackEntry>(db, 'SELECT '+columns+' FROM customer_feedback WHERE order_id=? AND id=?', orderId, documentId(value));
  const selected = input.sourceId ? find(input.sourceId) ?? null : null;
  const cursor = input.before ? find(input.before) ?? fail('INVALID_INPUT') : null;
  const rows = many<FeedbackEntry>(db, 'SELECT '+columns+' FROM customer_feedback WHERE order_id=?'+
    (cursor ? ' AND (recorded_at,id)<(?,?)' : '')+' ORDER BY recorded_at DESC,id DESC LIMIT 21',
    orderId, ...(cursor ? [cursor.recordedAt, cursor.id] : []));
  return {entries: rows.slice(0,20), selected, services, hasMore: rows.length > 20};
}

function record(db: Sqlite, actor: string, orderId: string, input: Input) {
  keys(input, ['action','commandId','orderId','serviceId','theme','sentiment','comment']);
  const id = documentId(input.commandId);
  const serviceId = input.serviceId === null ? null : documentId(input.serviceId);
  const theme = option(feedbackThemes, input.theme);
  const sentiment = option(feedbackSentiments, input.sentiment);
  const comment = documentField(input.comment, 600, true);
  const services = orderScope(db, orderId);
  if (serviceId && !services.has(serviceId)) return fail('INVALID_TARGET');
  const prior = one<{matches:number}>(db, `SELECT (recorded_by=? AND order_id=? AND service_id IS ? AND theme=? AND sentiment=? AND comment=?) matches
    FROM customer_feedback WHERE id=?`, actor,orderId,serviceId,theme,sentiment,comment,id);
  if (prior) {
    if (!prior.matches) return fail('CONFLICT');
  } else {
    db.prepare(`INSERT INTO customer_feedback(id,order_id,service_id,theme,sentiment,comment,recorded_at,recorded_by)
      VALUES(?,?,?,?,?,?,?,?)`).run(id,orderId,serviceId,theme,sentiment,comment,Date.now(),actor);
  }
  return {id};
}

export function customerFeedback(settings: DataSettings, instance: string, token: string, input: Input) {
  const orderId = documentId(input.orderId);
  const context = {settings, instance, token};
  if (input.action === 'view') return withDocumentAccess(context, 'aftercare:open', false, db => readView(db, orderId, input));
  if (input.action === 'record') return withDocumentAccess(context, 'aftercare:open', true, (db, actor) => record(db,actor,orderId,input));
  return fail('INVALID_INPUT');
}
