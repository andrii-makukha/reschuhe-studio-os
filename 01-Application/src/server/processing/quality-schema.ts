import { openTreatmentPredicate } from './treatment-schema';

// Rebuild the unreferenced treatment ledger in one transaction; copy every v6 column before installing guards.
export const QUALITY_SCHEMA_SQL = `
CREATE TABLE quality_events (
 root_id TEXT NOT NULL, part INTEGER NOT NULL, assignment_version INTEGER NOT NULL,
 version INTEGER NOT NULL CHECK(version>0), kind TEXT NOT NULL CHECK(kind IN ('qc-submit','qc-pass','qc-return')),
 actor_id TEXT NOT NULL REFERENCES employee_accounts(id), occurred_at INTEGER NOT NULL CHECK(occurred_at>=0),
 results TEXT NOT NULL CHECK(json_type(results)='array' AND json_array_length(results)>0),
 selected TEXT NOT NULL CHECK(json_type(selected)='array'), reason TEXT, instruction TEXT, self_reason TEXT,
 command_id TEXT NOT NULL CHECK(length(command_id)=36), fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
 PRIMARY KEY(root_id,part,version), UNIQUE(actor_id,command_id),
 FOREIGN KEY(root_id,part,assignment_version) REFERENCES processing_events(root_id,part,version),
 CHECK((kind='qc-return' AND json_array_length(selected)>0 AND reason IS NOT NULL AND length(trim(reason)) BETWEEN 1 AND 400
 AND instruction IS NOT NULL AND length(trim(instruction)) BETWEEN 1 AND 400)
 OR (kind<>'qc-return' AND json_array_length(selected)=0 AND reason IS NULL AND instruction IS NULL)),
 CHECK(self_reason IS NULL OR (kind<>'qc-submit' AND length(trim(self_reason)) BETWEEN 1 AND 400))
) STRICT;
DROP TRIGGER treatment_guard;
DROP TRIGGER treatment_blocks_transfer;
DROP TRIGGER treatment_immutable;
DROP TRIGGER treatment_no_delete;
DROP INDEX treatment_worker_clock;
ALTER TABLE treatment_events RENAME TO treatment_legacy;
CREATE TABLE treatment_events (
  root_id TEXT NOT NULL, part INTEGER NOT NULL, assignment_version INTEGER NOT NULL,
  line_id TEXT NOT NULL REFERENCES commercial_lines(id) ON DELETE RESTRICT,
  version INTEGER NOT NULL CHECK(version BETWEEN 1 AND 9007199254740991),
  attempt INTEGER NOT NULL CHECK(attempt>=1),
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
INSERT INTO treatment_events SELECT * FROM treatment_legacy;
DROP TABLE treatment_legacy;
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
   OR (NEW.version=1 AND (NEW.kind<>'start' OR NEW.attempt<>1))
   OR (NEW.version>1 AND NOT EXISTS (SELECT 1 FROM treatment_events previous
      WHERE previous.root_id=NEW.root_id AND previous.part=NEW.part AND previous.line_id=NEW.line_id AND previous.version=NEW.version-1
      AND NEW.occurred_at>=previous.occurred_at AND (
        (previous.kind='finish' AND NEW.kind='start' AND NEW.attempt=previous.attempt+1 AND EXISTS (
          SELECT 1 FROM quality_events q, json_each(q.selected) pick, json_each(q.results) r
          WHERE q.root_id=NEW.root_id AND q.part=NEW.part AND q.kind='qc-return' AND q.occurred_at<=NEW.occurred_at
          AND q.version=(SELECT MAX(version) FROM quality_events WHERE root_id=q.root_id AND part=q.part)
          AND pick.value=NEW.line_id AND r.value->>'$.id'=NEW.line_id AND r.value->>'$.v'=previous.version)) OR
        (previous.kind='pause' AND NEW.kind='resume' AND NEW.attempt=previous.attempt) OR
        (previous.attempt=NEW.attempt AND previous.kind IN ('start','resume') AND NEW.kind IN ('pause','finish') AND previous.worker_id=NEW.worker_id AND NEW.credit_ms=NEW.occurred_at-previous.occurred_at))));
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
CREATE TRIGGER quality_guard BEFORE INSERT ON quality_events BEGIN
 SELECT RAISE(ABORT,'QC_VERSION') WHERE NEW.version<>1+coalesce((SELECT max(version) FROM quality_events WHERE root_id=NEW.root_id AND part=NEW.part),0)
 OR NOT EXISTS(SELECT 1 FROM processing_events e WHERE e.root_id=NEW.root_id AND e.part=NEW.part AND e.version=NEW.assignment_version
 AND e.version=(SELECT max(version) FROM processing_events WHERE root_id=e.root_id AND part=e.part)
 AND e.to_id IS NOT NULL AND e.occurred_at<=NEW.occurred_at AND (NEW.kind<>'qc-submit' OR e.to_id=NEW.actor_id))
 OR (NEW.version=1 AND NEW.kind<>'qc-submit') OR (NEW.version>1 AND NOT EXISTS(
 SELECT 1 FROM quality_events p WHERE p.root_id=NEW.root_id AND p.part=NEW.part AND p.version=NEW.version-1
 AND p.occurred_at<=NEW.occurred_at AND ((p.kind='qc-submit' AND NEW.kind IN ('qc-return','qc-pass') AND NEW.results=p.results)
 OR (p.kind='qc-return' AND NEW.kind='qc-submit' AND NOT EXISTS(
 SELECT 1 FROM json_each(p.results) r JOIN json_each(p.selected) s ON s.value=r.value->>'$.id'
 JOIN json_each(NEW.results) n ON n.value->>'$.id'=s.value WHERE n.value->>'$.v'<=r.value->>'$.v')))));
 SELECT RAISE(ABORT,'QC_SCOPE') WHERE json_array_length(NEW.results)<>(
 SELECT count(*) FROM work_lots w JOIN commercial_acceptances a ON a.order_id=w.order_id
 JOIN commercial_lines l ON l.draft_id=a.draft_id AND l.order_item_id=w.order_item_id WHERE w.id=NEW.root_id)
 OR json_array_length(NEW.results)<>(SELECT count(DISTINCT (value->>'$.id')) FROM json_each(NEW.results))
 OR EXISTS(SELECT 1 FROM json_each(NEW.results) r WHERE NOT EXISTS(
 SELECT 1 FROM treatment_events t WHERE t.root_id=NEW.root_id AND t.part=NEW.part AND t.line_id=r.value->>'$.id'
 AND t.version=r.value->>'$.v' AND t.attempt=r.value->>'$.attempt' AND t.kind='finish' AND t.occurred_at<=NEW.occurred_at
 AND NOT EXISTS(SELECT 1 FROM treatment_events n WHERE n.root_id=t.root_id AND n.part=t.part AND n.line_id=t.line_id AND n.version>t.version)))
 OR EXISTS(SELECT 1 FROM json_each(NEW.selected) s WHERE NOT EXISTS(SELECT 1 FROM json_each(NEW.results) r WHERE r.value->>'$.id'=s.value));
END;
CREATE TRIGGER quality_blocks_transfer BEFORE INSERT ON processing_events WHEN NEW.kind='transfer' BEGIN
 SELECT RAISE(ABORT,'QC_LOCKED') WHERE (SELECT kind FROM quality_events WHERE root_id=NEW.root_id AND part=NEW.part ORDER BY version DESC LIMIT 1) IN ('qc-pass','qc-submit');
END;
CREATE TRIGGER quality_immutable BEFORE UPDATE ON quality_events BEGIN SELECT RAISE(ABORT,'QC_IMMUTABLE'); END;
CREATE TRIGGER quality_no_delete BEFORE DELETE ON quality_events BEGIN SELECT RAISE(ABORT,'QC_IMMUTABLE'); END;
`;
