import 'server-only';
import { one, type Sqlite } from '../customer-workspace/customer-repository';

// The historical intake row never changes. Its single split event carries both quantities.
// Derive only current leaves, then attach the last responsibility event for each independent slot.
export const physicalLeafSource = ` FROM orders o JOIN work_lots w ON w.order_id=o.id
 JOIN order_items i ON i.id=w.order_item_id AND i.order_id=o.id LEFT JOIN assets s ON s.id=w.asset_id
 LEFT JOIN processing_events split ON split.root_id=w.id AND split.part=0 AND split.kind='split'
 JOIN (SELECT 0 part UNION ALL SELECT 1 UNION ALL SELECT 2) slot
   ON (split.root_id IS NULL AND slot.part=0 OR split.root_id IS NOT NULL AND slot.part>0)
 LEFT JOIN processing_events e ON e.root_id=w.id AND e.part=slot.part AND e.version=(
   SELECT MAX(v.version) FROM processing_events v WHERE v.root_id=w.id AND v.part=slot.part)
 LEFT JOIN employee_accounts owner ON owner.id=e.to_id
 LEFT JOIN pickup_tags visit_tag ON visit_tag.root_id=w.id AND visit_tag.part=slot.part
 LEFT JOIN pickup_handovers handover ON handover.tag_id=visit_tag.id
 WHERE w.lifecycle='Registered'`;
export const leafSource = physicalLeafSource + " AND o.lifecycle='Accepted'";
export const quantity = 'CASE slot.part WHEN 1 THEN split.first_qty WHEN 2 THEN split.second_qty ELSE w.quantity END';
export const leafId = "CASE slot.part WHEN 0 THEN w.id ELSE w.id||'.'||slot.part END";
export const eligible = ` FROM employee_accounts a JOIN password_credentials cred ON cred.employee_id=a.id
 WHERE a.active=1 AND cred.must_change=0 AND EXISTS(SELECT 1 FROM employee_roles r WHERE r.employee_id=a.id AND r.role IN ('Management','ProcessingEmployee'))`;
export function canManage(db: Sqlite, actor: string) {
  return !!one(db,"SELECT 1 FROM employee_roles WHERE employee_id=? AND role='Management'",actor);
}
