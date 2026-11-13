import { openTreatmentPredicate } from '../processing/treatment-schema';

export const shiftTables = ['shift_events'] as const;
export const SHIFT_SCHEMA_SQL = `
CREATE TABLE shift_events (
  employee_id TEXT NOT NULL REFERENCES employee_accounts(id),
  version INTEGER NOT NULL CHECK(version BETWEEN 1 AND 9007199254740991),
  shift_start INTEGER NOT NULL CHECK(shift_start BETWEEN 1 AND version),
  kind TEXT NOT NULL CHECK(kind IN ('start','break','resume','end')),
  occurred_at INTEGER NOT NULL CHECK(occurred_at BETWEEN 0 AND 8640000000000000),
  command_id TEXT NOT NULL CHECK(length(command_id)=36),
  PRIMARY KEY(employee_id,version), UNIQUE(employee_id,command_id)
) STRICT;
CREATE INDEX shift_time ON shift_events(employee_id,occurred_at,version);
CREATE INDEX shift_journal ON shift_events(employee_id,shift_start,version);
CREATE TRIGGER shift_transition BEFORE INSERT ON shift_events BEGIN
  SELECT RAISE(ABORT,'SHIFT_TRANSITION') WHERE
    NEW.version<>1+coalesce((SELECT max(version) FROM shift_events WHERE employee_id=NEW.employee_id),0)
    OR (NEW.kind='start')<>(NEW.shift_start=NEW.version)
    OR (NEW.version=1 AND NEW.kind<>'start')
    OR (NEW.version>1 AND NOT EXISTS (
      SELECT 1 FROM shift_events p WHERE p.employee_id=NEW.employee_id AND p.version=NEW.version-1
      AND p.occurred_at<=NEW.occurred_at AND (
        (p.kind='end' AND NEW.kind='start') OR
        (p.shift_start=NEW.shift_start AND (
          (p.kind IN ('start','resume') AND NEW.kind IN ('break','end')) OR
          (p.kind='break' AND NEW.kind IN ('resume','end')))))));
  SELECT RAISE(ABORT,'ACTIVE_SERVICE') WHERE NEW.kind IN ('break','end') AND EXISTS (
    SELECT 1 FROM treatment_events t WHERE t.worker_id=NEW.employee_id AND ${openTreatmentPredicate});
  SELECT RAISE(ABORT,'CLOCK_CONFLICT') WHERE EXISTS (
    SELECT 1 FROM treatment_events t WHERE t.worker_id=NEW.employee_id AND t.occurred_at>NEW.occurred_at);
END;
CREATE TRIGGER treatment_on_shift BEFORE INSERT ON treatment_events WHEN NEW.kind IN ('start','resume') BEGIN
  SELECT RAISE(ABORT,'SHIFT_REQUIRED') WHERE NOT EXISTS (
    SELECT 1 FROM shift_events s WHERE s.employee_id=NEW.worker_id
    AND s.version=(SELECT max(version) FROM shift_events WHERE employee_id=NEW.worker_id)
    AND s.kind IN ('start','resume') AND s.occurred_at<=NEW.occurred_at);
END;
CREATE TRIGGER shift_immutable BEFORE UPDATE ON shift_events BEGIN SELECT RAISE(ABORT,'SHIFT_IMMUTABLE'); END;
CREATE TRIGGER shift_no_delete BEFORE DELETE ON shift_events BEGIN SELECT RAISE(ABORT,'SHIFT_IMMUTABLE'); END;
`;
