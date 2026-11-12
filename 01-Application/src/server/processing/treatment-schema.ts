// An opening event is active until its immediate successor closes that interval.
// Migration 6 also guards the existing transfer path for callers using schema 5 semantics.
export const openTreatmentPredicate = `t.kind IN ('start','resume') AND NOT EXISTS (
  SELECT 1 FROM treatment_events next WHERE next.root_id=t.root_id AND next.part=t.part
    AND next.line_id=t.line_id AND next.version=t.version+1)`;

export const TREATMENT_SCHEMA_SQL = `
CREATE TABLE treatment_events (
  root_id TEXT NOT NULL, part INTEGER NOT NULL, assignment_version INTEGER NOT NULL,
  line_id TEXT NOT NULL REFERENCES commercial_lines(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK(version BETWEEN 1 AND 9007199254740991),
  attempt INTEGER NOT NULL CHECK(attempt=1),
  kind TEXT NOT NULL CHECK(kind IN ('start','pause','resume','finish')),
  actor_id TEXT NOT NULL REFERENCES employee_accounts(id),
  worker_id TEXT NOT NULL REFERENCES employee_accounts(id),
  occurred_at INTEGER NOT NULL CHECK(occurred_at BETWEEN 0 AND 8640000000000000),
  credit_ms INTEGER NOT NULL CHECK(credit_ms>=0),
  quantity INTEGER NOT NULL CHECK(quantity>0),
  reason TEXT, command_id TEXT NOT NULL CHECK(length(command_id)=36),
  fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
  PRIMARY KEY(root_id,part,line_id,version), UNIQUE(actor_id,command_id),
  FOREIGN KEY(root_id,part,assignment_version) REFERENCES processing_events(root_id,part,version),
  CHECK((kind='pause' AND reason IS NOT NULL AND length(trim(reason)) BETWEEN 1 AND 400)
    OR (kind<>'pause' AND reason IS NULL)),
  CHECK(actor_id=worker_id OR kind='pause'),
  CHECK(credit_ms=0 OR kind IN ('pause','finish'))
) STRICT;
CREATE INDEX treatment_worker_clock ON treatment_events(worker_id,occurred_at);
CREATE TRIGGER treatment_guard BEFORE INSERT ON treatment_events BEGIN
 SELECT RAISE(ABORT,'TREATMENT_SCOPE') WHERE NOT EXISTS (
   SELECT 1 FROM work_lots w JOIN orders o ON o.id=w.order_id JOIN commercial_acceptances a ON a.order_id=o.id
   JOIN commercial_lines l ON l.id=NEW.line_id AND l.order_item_id=w.order_item_id AND l.draft_id=a.draft_id
   JOIN processing_events e ON e.root_id=w.id AND e.part=NEW.part AND e.version=NEW.assignment_version
   LEFT JOIN processing_events split ON split.root_id=w.id AND split.part=0 AND split.kind='split'
   WHERE w.id=NEW.root_id AND o.lifecycle='Accepted' AND w.lifecycle='Registered' AND e.to_id=NEW.worker_id
     AND e.occurred_at<=NEW.occurred_at AND e.version=(SELECT MAX(version) FROM processing_events WHERE root_id=w.id AND part=NEW.part)
     AND NEW.quantity=CASE NEW.part WHEN 0 THEN w.quantity WHEN 1 THEN split.first_qty ELSE split.second_qty END);
 SELECT RAISE(ABORT,'TREATMENT_TRANSITION') WHERE
   NEW.version<>1+coalesce((SELECT max(version) FROM treatment_events WHERE root_id=NEW.root_id AND part=NEW.part AND line_id=NEW.line_id),0)
   OR (NEW.version=1)<>(NEW.kind='start')
   OR (NEW.version>1 AND NOT EXISTS (SELECT 1 FROM treatment_events previous
      WHERE previous.root_id=NEW.root_id AND previous.part=NEW.part AND previous.line_id=NEW.line_id AND previous.version=NEW.version-1
      AND NEW.occurred_at>=previous.occurred_at AND (
        (previous.kind='pause' AND NEW.kind='resume') OR
        (previous.kind IN ('start','resume') AND NEW.kind IN ('pause','finish') AND previous.worker_id=NEW.worker_id AND NEW.credit_ms=NEW.occurred_at-previous.occurred_at))));
 SELECT RAISE(ABORT,'TREATMENT_BUSY') WHERE NEW.kind IN ('start','resume') AND (
   EXISTS (SELECT 1 FROM treatment_events t WHERE t.root_id=NEW.root_id AND t.part=NEW.part AND ${openTreatmentPredicate})
   OR EXISTS (SELECT 1 FROM treatment_events t WHERE t.worker_id=NEW.worker_id AND ${openTreatmentPredicate})
   OR EXISTS (SELECT 1 FROM treatment_events t WHERE t.worker_id=NEW.worker_id AND t.occurred_at>NEW.occurred_at));
END;
CREATE TRIGGER treatment_blocks_transfer BEFORE INSERT ON processing_events WHEN NEW.kind='transfer' BEGIN
 SELECT RAISE(ABORT,'PAUSE_REQUIRED') WHERE EXISTS (SELECT 1 FROM treatment_events t
  WHERE t.root_id=NEW.root_id AND t.part=NEW.part AND ${openTreatmentPredicate});
END;
CREATE TRIGGER treatment_immutable BEFORE UPDATE ON treatment_events BEGIN SELECT RAISE(ABORT,'TREATMENT_IMMUTABLE'); END;
CREATE TRIGGER treatment_no_delete BEFORE DELETE ON treatment_events BEGIN SELECT RAISE(ABORT,'TREATMENT_IMMUTABLE'); END;
`;
