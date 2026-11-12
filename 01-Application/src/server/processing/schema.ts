// Each append is one durable event AND its minimal idempotent receipt. A split creates exactly
// two immutable child slots (root,1) and (root,2) in this row; no partially created child is possible.
export const PROCESSING_SCHEMA_SQL = `
CREATE TABLE processing_events (
  root_id TEXT NOT NULL REFERENCES work_lots(id) ON DELETE RESTRICT,
  part INTEGER NOT NULL CHECK(part IN (0,1,2)),
  version INTEGER NOT NULL CHECK(version BETWEEN 1 AND 9007199254740991),
  kind TEXT NOT NULL CHECK(kind IN ('claim','assign','transfer','split')),
  actor_id TEXT NOT NULL REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  command_id TEXT NOT NULL CHECK(length(command_id)=36),
  fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
  occurred_at INTEGER NOT NULL CHECK(occurred_at>=0),
  from_id TEXT REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  to_id TEXT REFERENCES employee_accounts(id) ON DELETE RESTRICT,
  reason TEXT,
  first_qty INTEGER, second_qty INTEGER,
  PRIMARY KEY(root_id,part,version), UNIQUE(actor_id,command_id),
  CHECK((kind='split' AND part=0 AND version=1 AND first_qty IS NOT NULL AND second_qty IS NOT NULL
    AND first_qty>0 AND second_qty>0 AND to_id IS NULL) OR
    (kind<>'split' AND first_qty IS NULL AND second_qty IS NULL AND to_id IS NOT NULL)),
  CHECK((kind='transfer' AND from_id IS NOT NULL AND from_id<>to_id AND reason IS NOT NULL AND length(trim(reason)) BETWEEN 1 AND 400)
    OR (kind<>'transfer' AND from_id IS NULL AND reason IS NULL)),
  CHECK(kind<>'claim' OR to_id=actor_id)
) STRICT;
CREATE TRIGGER processing_event_guard BEFORE INSERT ON processing_events
BEGIN
 SELECT RAISE(ABORT,'PROCESSING_SCOPE') WHERE NOT EXISTS(SELECT 1 FROM work_lots w JOIN orders o ON o.id=w.order_id
   JOIN commercial_acceptances c ON c.order_id=o.id WHERE w.id=NEW.root_id AND o.lifecycle='Accepted' AND w.lifecycle='Registered');
 SELECT RAISE(ABORT,'PROCESSING_VERSION') WHERE NEW.version<>1+coalesce((SELECT MAX(version) FROM processing_events
   WHERE root_id=NEW.root_id AND part=NEW.part),0);
 SELECT RAISE(ABORT,'PROCESSING_LEAF') WHERE (NEW.part<>0)<>EXISTS(SELECT 1 FROM processing_events
   WHERE root_id=NEW.root_id AND part=0 AND kind='split');
 SELECT RAISE(ABORT,'PROCESSING_SPLIT') WHERE NEW.kind='split' AND NOT EXISTS(SELECT 1 FROM work_lots
   WHERE id=NEW.root_id AND mode='group' AND asset_id IS NULL AND quantity=NEW.first_qty+NEW.second_qty);
 SELECT RAISE(ABORT,'PROCESSING_OWNER') WHERE NEW.from_id IS NOT (SELECT to_id FROM processing_events
   WHERE root_id=NEW.root_id AND part=NEW.part ORDER BY version DESC LIMIT 1);
 SELECT RAISE(ABORT,'PROCESSING_TARGET') WHERE NEW.to_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM employee_accounts a
   JOIN employee_roles r ON r.employee_id=a.id JOIN password_credentials c ON c.employee_id=a.id
   WHERE a.id=NEW.to_id AND a.active=1 AND c.must_change=0 AND r.role IN ('Management','ProcessingEmployee'));
END;
CREATE TRIGGER processing_event_immutable BEFORE UPDATE ON processing_events BEGIN SELECT RAISE(ABORT,'PROCESSING_IMMUTABLE'); END;
CREATE TRIGGER processing_event_no_delete BEFORE DELETE ON processing_events BEGIN SELECT RAISE(ABORT,'PROCESSING_IMMUTABLE'); END;
`;
