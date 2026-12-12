// Schema 41 (S11 / F74, owner approval 11.12.2026): planned shift windows, overtime cases and decisions, automatic
// closures and pauses, the weekly and monthly review, and decisions taken by a deputy in the existing journals.
// Every table only grows (triggers below), carries studio_id (ADR-multi-studio) and is STRICT. Existing tables and
// migrations 1-40 stay unchanged: the system author of an automatic close lives here, not in shift_events.
export const shiftControlTables = ['shift_plans', 'overtime_cases', 'overtime_decisions', 'shift_auto_closures', 'shift_auto_pauses', 'review_marks', 'review_closures', 'delegated_decisions'] as const;
const studio = `studio_id TEXT NOT NULL DEFAULT 'main' CHECK(studio_id NOT GLOB '*[^a-z0-9]*' AND length(studio_id) BETWEEN 1 AND 32)`;
const command = `command_id TEXT NOT NULL UNIQUE CHECK(length(command_id)=36)`;
const instant = (name: string, nullable = false) => `${name} INTEGER${nullable ? '' : ' NOT NULL'} CHECK(${name}${nullable ? ' IS NULL OR ' + name : ''} BETWEEN 0 AND 8640000000000000)`;
const day = (name: string) => `${name} TEXT NOT NULL CHECK(${name} GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]')`;
const role = (name: string) => `${name} TEXT NOT NULL CHECK(${name} IN ('manager','deputy'))`;
const immutable = shiftControlTables.map(name => `
CREATE TRIGGER ${name}_no_update BEFORE UPDATE ON ${name} BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;
CREATE TRIGGER ${name}_no_delete BEFORE DELETE ON ${name} BEGIN SELECT RAISE(ABORT,'IMMUTABLE'); END;`).join('');

export const shiftControlSchema = `
UPDATE application_metadata SET schema_version=41 WHERE singleton=1;
CREATE TABLE shift_plans (
  ${studio},
  employee_id TEXT NOT NULL REFERENCES employee_accounts(id),
  shift_start INTEGER NOT NULL,
  ${day('berlin_day')},
  kind TEXT NOT NULL CHECK(kind IN ('workday','off-hours','legacy')),
  ${instant('planned_start', true)},
  ${instant('planned_end', true)},
  settings_version INTEGER NOT NULL CHECK(settings_version>=0),
  ${instant('created_at')},
  ${command},
  PRIMARY KEY(studio_id,employee_id,shift_start),
  FOREIGN KEY(employee_id,shift_start) REFERENCES shift_events(employee_id,version),
  CHECK((kind='workday' AND planned_start IS NOT NULL AND planned_end IS NOT NULL AND planned_end>planned_start) OR (kind<>'workday' AND planned_start IS NULL AND planned_end IS NULL))
) STRICT;
CREATE TRIGGER shift_plan_of_start BEFORE INSERT ON shift_plans BEGIN
  SELECT RAISE(ABORT,'INVALID_PLAN') WHERE NOT EXISTS (SELECT 1 FROM shift_events WHERE employee_id=NEW.employee_id AND version=NEW.shift_start AND kind='start');
END;
CREATE TABLE overtime_cases (
  ${studio},
  id TEXT NOT NULL CHECK(length(id)=36),
  employee_id TEXT NOT NULL REFERENCES employee_accounts(id),
  shift_start INTEGER NOT NULL,
  origin TEXT NOT NULL CHECK(origin IN ('request','extension','early-start','off-hours')),
  ${instant('from_at')},
  ${instant('until_at')},
  reason_code TEXT CHECK(reason_code IS NULL OR length(reason_code) BETWEEN 1 AND 40),
  reason_text TEXT CHECK(reason_text IS NULL OR length(trim(reason_text)) BETWEEN 1 AND 500),
  reasons_version INTEGER CHECK(reasons_version IS NULL OR reasons_version>=0),
  created_by TEXT REFERENCES employee_accounts(id),
  ${instant('created_at')},
  previous_case_id TEXT,
  ${command},
  PRIMARY KEY(studio_id,id),
  FOREIGN KEY(studio_id,employee_id,shift_start) REFERENCES shift_plans(studio_id,employee_id,shift_start),
  FOREIGN KEY(studio_id,previous_case_id) REFERENCES overtime_cases(studio_id,id),
  CHECK(until_at>from_at),
  CHECK((origin IN ('request','extension') AND created_by IS NOT NULL AND reason_code IS NOT NULL AND reasons_version IS NOT NULL)
    OR (origin IN ('early-start','off-hours') AND created_by IS NULL AND reason_code IS NULL AND reason_text IS NULL AND reasons_version IS NULL)),
  CHECK((origin='extension')=(previous_case_id IS NOT NULL))
) STRICT;
CREATE INDEX overtime_cases_shift ON overtime_cases(studio_id,employee_id,shift_start);
CREATE INDEX overtime_cases_time ON overtime_cases(studio_id,created_at);
CREATE TABLE overtime_decisions (
  ${studio},
  case_id TEXT NOT NULL,
  version INTEGER NOT NULL CHECK(version>0),
  decision TEXT NOT NULL CHECK(decision IN ('approved','rejected','changed')),
  ${instant('until_at', true)},
  decided_by TEXT NOT NULL REFERENCES employee_accounts(id),
  self_review INTEGER NOT NULL CHECK(self_review IN (0,1)),
  comment TEXT CHECK(comment IS NULL OR length(trim(comment)) BETWEEN 1 AND 500),
  ${instant('decided_at')},
  ${role('decided_as')},
  settings_version INTEGER CHECK(settings_version IS NULL OR settings_version>=0),
  closed_shift INTEGER NOT NULL CHECK(closed_shift IN (0,1)),
  ${command},
  PRIMARY KEY(studio_id,case_id,version),
  FOREIGN KEY(studio_id,case_id) REFERENCES overtime_cases(studio_id,id),
  CHECK((decision='changed')=(until_at IS NOT NULL)),
  CHECK((decision<>'rejected' AND self_review=0) OR comment IS NOT NULL),
  CHECK((decided_as='deputy')=(settings_version IS NOT NULL))
) STRICT;
CREATE TRIGGER overtime_decision_guard BEFORE INSERT ON overtime_decisions BEGIN
  SELECT RAISE(ABORT,'CONFLICT') WHERE NEW.version<>1+coalesce((SELECT max(version) FROM overtime_decisions WHERE studio_id=NEW.studio_id AND case_id=NEW.case_id),0);
  SELECT RAISE(ABORT,'INVALID_DECISION') WHERE NOT EXISTS (SELECT 1 FROM overtime_cases c WHERE c.studio_id=NEW.studio_id AND c.id=NEW.case_id
    AND c.created_at<=NEW.decided_at AND NEW.self_review=(c.employee_id=NEW.decided_by) AND (NEW.decided_as='manager' OR c.employee_id<>NEW.decided_by)
    AND (NEW.until_at IS NULL OR NEW.until_at>c.from_at));
END;
CREATE TABLE shift_auto_closures (
  ${studio},
  employee_id TEXT NOT NULL REFERENCES employee_accounts(id),
  end_version INTEGER NOT NULL,
  shift_start INTEGER NOT NULL,
  basis TEXT NOT NULL CHECK(basis IN ('planned-end','overtime-end','pending-until','rejected-overtime','off-hours-limit')),
  case_id TEXT,
  ${instant('due_at')},
  ${instant('closed_at')},
  late INTEGER NOT NULL CHECK(late IN (0,1)),
  ${instant('created_at')},
  ${command},
  PRIMARY KEY(studio_id,employee_id,end_version),
  FOREIGN KEY(employee_id,end_version) REFERENCES shift_events(employee_id,version),
  FOREIGN KEY(studio_id,case_id) REFERENCES overtime_cases(studio_id,id),
  CHECK(closed_at>=due_at OR late=0),
  CHECK((basis IN ('overtime-end','pending-until','rejected-overtime'))=(case_id IS NOT NULL))
) STRICT;
CREATE INDEX shift_auto_closures_due ON shift_auto_closures(studio_id,due_at);
CREATE TRIGGER shift_auto_closure_of_end BEFORE INSERT ON shift_auto_closures BEGIN
  SELECT RAISE(ABORT,'INVALID_CLOSURE') WHERE NOT EXISTS (SELECT 1 FROM shift_events WHERE employee_id=NEW.employee_id
    AND version=NEW.end_version AND kind='end' AND shift_start=NEW.shift_start AND occurred_at=NEW.closed_at);
END;
CREATE TABLE shift_auto_pauses (
  ${studio},
  root_id TEXT NOT NULL,
  part INTEGER NOT NULL,
  line_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  employee_id TEXT NOT NULL REFERENCES employee_accounts(id),
  end_version INTEGER NOT NULL,
  ${instant('created_at')},
  PRIMARY KEY(studio_id,root_id,part,line_id,version),
  FOREIGN KEY(root_id,part,line_id,version) REFERENCES treatment_events(root_id,part,line_id,version),
  FOREIGN KEY(studio_id,employee_id,end_version) REFERENCES shift_auto_closures(studio_id,employee_id,end_version)
) STRICT;
CREATE TRIGGER shift_auto_pause_of_worker BEFORE INSERT ON shift_auto_pauses BEGIN
  SELECT RAISE(ABORT,'INVALID_PAUSE') WHERE NOT EXISTS (SELECT 1 FROM treatment_events WHERE root_id=NEW.root_id AND part=NEW.part
    AND line_id=NEW.line_id AND version=NEW.version AND kind='pause' AND worker_id=NEW.employee_id);
END;
CREATE TABLE review_marks (
  ${studio},
  period_kind TEXT NOT NULL CHECK(period_kind IN ('week','month')),
  ${day('period_start')},
  item TEXT NOT NULL CHECK(item IN ('shifts','overtime','corrections','arbzg','timesheets','register','weeks')),
  version INTEGER NOT NULL CHECK(version>0),
  state TEXT NOT NULL CHECK(state IN ('checked','viewed')),
  records_seen INTEGER NOT NULL CHECK(records_seen>=0),
  fingerprint TEXT NOT NULL CHECK(length(fingerprint)=64),
  marked_by TEXT NOT NULL REFERENCES employee_accounts(id),
  ${role('marked_as')},
  ${instant('marked_at')},
  ${command},
  PRIMARY KEY(studio_id,period_kind,period_start,item,version),
  CHECK(period_kind='month' OR item NOT IN ('weeks','register')),
  CHECK(period_kind='week' OR item NOT IN ('shifts','corrections','arbzg')),
  CHECK((state='viewed')=(item IN ('arbzg','register')))
) STRICT;
CREATE INDEX review_marks_period ON review_marks(studio_id,period_kind,period_start);
CREATE TRIGGER review_mark_sequence BEFORE INSERT ON review_marks BEGIN
  SELECT RAISE(ABORT,'CONFLICT') WHERE NEW.version<>1+coalesce((SELECT max(version) FROM review_marks WHERE studio_id=NEW.studio_id
    AND period_kind=NEW.period_kind AND period_start=NEW.period_start AND item=NEW.item),0);
END;
CREATE TABLE review_closures (
  ${studio},
  period_kind TEXT NOT NULL CHECK(period_kind IN ('week','month')),
  ${day('period_start')},
  version INTEGER NOT NULL CHECK(version>0),
  closed_by TEXT NOT NULL REFERENCES employee_accounts(id),
  ${role('closed_as')},
  ${instant('closed_at')},
  marks TEXT NOT NULL CHECK(json_valid(marks) AND json_type(marks)='object'),
  ${command},
  PRIMARY KEY(studio_id,period_kind,period_start,version)
) STRICT;
CREATE TRIGGER review_closure_sequence BEFORE INSERT ON review_closures BEGIN
  SELECT RAISE(ABORT,'CONFLICT') WHERE NEW.version<>1+coalesce((SELECT max(version) FROM review_closures WHERE studio_id=NEW.studio_id
    AND period_kind=NEW.period_kind AND period_start=NEW.period_start),0);
END;
CREATE TABLE delegated_decisions (
  ${studio},
  kind TEXT NOT NULL CHECK(kind IN ('correction','amendment')),
  decision_key TEXT NOT NULL CHECK(length(decision_key) BETWEEN 1 AND 80),
  deputy_id TEXT NOT NULL REFERENCES employee_accounts(id),
  settings_version INTEGER NOT NULL CHECK(settings_version>=0),
  ${instant('decided_at')},
  ${command},
  PRIMARY KEY(studio_id,kind,decision_key)
) STRICT;
${immutable}
`;
