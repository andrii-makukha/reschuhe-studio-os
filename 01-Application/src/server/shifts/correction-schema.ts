import { openTreatmentPredicate } from '../processing/treatment-schema';
export const correctionTables=['shift_corrections','shift_correction_decisions'] as const;
const immutable=(name:string)=>`
CREATE TRIGGER ${name}_immutable BEFORE UPDATE ON ${name} BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER ${name}_no_delete BEFORE DELETE ON ${name} BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;`;

export const CORRECTIONS_SCHEMA_SQL=`
CREATE TABLE shift_corrections (
  id INTEGER PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employee_accounts(id),
  requested_by TEXT NOT NULL REFERENCES employee_accounts(id),
  shift_start INTEGER NOT NULL,
  last_version INTEGER NOT NULL,
  prior_revision INTEGER NOT NULL CHECK(prior_revision>=0),
  reference_date TEXT NOT NULL CHECK(length(reference_date)=10),
  start_at INTEGER NOT NULL,
  old_end INTEGER,
  proposed_end INTEGER NOT NULL CHECK(proposed_end>=start_at AND proposed_end<=requested_at),
  reason TEXT NOT NULL CHECK(length(trim(reason)) BETWEEN 1 AND 600),
  requested_at INTEGER NOT NULL,
  command_id TEXT NOT NULL CHECK(length(command_id)=36),
  fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
  before_work INTEGER NOT NULL CHECK(before_work>=0),
  before_break INTEGER NOT NULL CHECK(before_break>=0),
  after_work INTEGER NOT NULL CHECK(after_work>=0),
  after_break INTEGER NOT NULL CHECK(after_break>=0),
  UNIQUE(requested_by,command_id),
  FOREIGN KEY(employee_id,shift_start) REFERENCES shift_events(employee_id,version),
  FOREIGN KEY(employee_id,last_version) REFERENCES shift_events(employee_id,version)
) STRICT;
CREATE INDEX corrections_for_shift ON shift_corrections(employee_id,shift_start,id DESC);
CREATE TRIGGER shift_correction_pending BEFORE INSERT ON shift_corrections BEGIN
  SELECT RAISE(ABORT,'CORRECTION_PENDING') WHERE EXISTS (
    SELECT 1 FROM shift_corrections r LEFT JOIN shift_correction_decisions d ON d.request_id=r.id
    WHERE r.employee_id=NEW.employee_id AND r.shift_start=NEW.shift_start AND d.request_id IS NULL);
END;
CREATE TABLE shift_correction_decisions (
  request_id INTEGER PRIMARY KEY REFERENCES shift_corrections(id),
  actor_id TEXT NOT NULL REFERENCES employee_accounts(id),
  result TEXT NOT NULL CHECK(result IN ('approved','rejected')),
  note TEXT NOT NULL CHECK(length(note)<=600 AND (result='approved' OR length(trim(note))>0)),
  self_review INTEGER NOT NULL CHECK(self_review IN (0,1)),
  decided_at INTEGER NOT NULL,
  command_id TEXT NOT NULL CHECK(length(command_id)=36),
  fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
  UNIQUE(actor_id,command_id)
) STRICT;
CREATE TRIGGER shift_decision_guard BEFORE INSERT ON shift_correction_decisions BEGIN
  SELECT RAISE(ABORT,'INVALID_DECISION') WHERE NOT EXISTS (
    SELECT 1 FROM shift_corrections r WHERE r.id=NEW.request_id AND r.requested_at<=NEW.decided_at
    AND NEW.self_review=(r.requested_by=NEW.actor_id OR r.employee_id=NEW.actor_id)
    AND (NEW.self_review=0 OR length(trim(NEW.note))>0));
END;
${immutable('shift_corrections')}
${immutable('shift_correction_decisions')}
DROP TRIGGER shift_transition;
CREATE TRIGGER shift_transition BEFORE INSERT ON shift_events BEGIN
  SELECT RAISE(ABORT,'SHIFT_TRANSITION') WHERE
    NEW.version<>1+coalesce((SELECT max(version) FROM shift_events WHERE employee_id=NEW.employee_id),0)
    OR (NEW.kind='start')<>(NEW.shift_start=NEW.version)
    OR (NEW.version=1 AND NEW.kind<>'start')
    OR (NEW.version>1 AND NOT EXISTS (
      SELECT 1 FROM shift_events p WHERE p.employee_id=NEW.employee_id AND p.version=NEW.version-1
      AND coalesce((SELECT r.proposed_end FROM shift_corrections r JOIN shift_correction_decisions d ON d.request_id=r.id
            WHERE r.employee_id=p.employee_id AND r.shift_start=p.shift_start AND p.kind='end' AND d.result='approved' ORDER BY r.id DESC LIMIT 1),p.occurred_at)<=NEW.occurred_at
      AND ((p.kind='end' AND NEW.kind='start') OR (p.shift_start=NEW.shift_start AND (
        (p.kind IN ('start','resume') AND NEW.kind IN ('break','end')) OR (p.kind='break' AND NEW.kind IN ('resume','end')))))));
  SELECT RAISE(ABORT,'ACTIVE_SERVICE') WHERE NEW.kind IN ('break','end') AND EXISTS (
    SELECT 1 FROM treatment_events t WHERE t.worker_id=NEW.employee_id AND ${openTreatmentPredicate});
  SELECT RAISE(ABORT,'CLOCK_CONFLICT') WHERE EXISTS (
    SELECT 1 FROM treatment_events t WHERE t.worker_id=NEW.employee_id AND t.occurred_at>NEW.occurred_at);
END;`;
